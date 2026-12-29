// The app never places an order at the broker: what the adapter sends, and what the broker code spells out.
// The live notice stream is a WebSocket, not an HTTP request, and is left out.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { MERITZ_BASE_URL } from '../src/meritz/info'
import { meritzPlatform } from '../src/meritz/session'
import type { PlatformSession } from '../src/types'
import { ACCOUNT, fakeDeps, fixture, meritzFetch, type MeritzRoute } from './meritz-fetch'

const route = (match: string, name: string): MeritzRoute => ({ match, body: fixture(name) })
const history = fixture('orders-history').pages as unknown[]

const ROUTES: MeritzRoute[] = [
  route('/oauth2/token', 'token'),
  { match: '/oauth2/token', body: { ...fixture('token'), access_token: 'TOKEN-BBBBBBBB-0002' } },
  // A revoked token first, so the renewal is driven too.
  { match: '/trading/v1/overseas/orders/estimate', status: 500, body: fixture('error-egw00121') },
  route('/trading/v1/overseas/orders/estimate', 'estimate'),
  route('/accounts/v1/me/overseas/holdings', 'holdings-mixed'),
  route('/market/v1/overseas/prices', 'prices-aapl'),
  route('/trading/v1/overseas/orders/today', 'orders-today'),
  ...history.map((body): MeritzRoute => ({ match: '/trading/v1/overseas/orders/history', body })),
  route('/trading/v1/overseas/orders/detail', 'orders-detail'),
  route('/trading/v1/overseas/reserved-orders', 'reserved-orders'),
]

const READS: Record<Exclude<keyof PlatformSession, 'close' | 'notices'>, (s: PlatformSession) => Promise<unknown>> = {
  cash: (s) => s.cash(),
  check: (s) => s.check(),
  holdings: (s) => s.holdings(),
  resolve: (s) => s.resolve('AAPL'),
  todayOrders: (s) => s.todayOrders(),
  ordersBetween: (s) => s.ordersBetween('2026-12-17', '2026-12-19'),
  executions: (s) => s.executions({ orderNo: '1234', orderDate: '2026-12-21' }),
  reservations: (s) => s.reservations('2026-12-21', '2026-12-31'),
}

test('every read of the Meritz adapter is a GET, and the only POST is the token request', async () => {
  const mf = meritzFetch(ROUTES)
  const session = meritzPlatform.open!(ACCOUNT, fakeDeps({ fetch: mf.fetch }))
  // A method added to the session fails here until it is driven.
  expect(Object.keys(session).filter((k) => k !== 'close').sort()).toEqual(Object.keys(READS).sort())
  for (const read of Object.values(READS)) await read(session)
  await session.close()

  const token = `POST ${MERITZ_BASE_URL}/oauth2/token`
  expect(mf.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url.href}`)).toEqual([token, token])
  expect(new Set(mf.calls.filter((c) => c.method === 'GET').map((c) => c.url.pathname))).toEqual(
    new Set(ROUTES.map((r) => r.match as string).filter((path) => path !== '/oauth2/token')),
  )
})

const ROOT = new URL('../../../', import.meta.url)
const SERVER_BROKER_FOLDERS = ['apps/server/src/wire/broker/', 'apps/server/src/domain/broker/']
const BROKER_FOLDERS = ['packages/brokers/src/', ...SERVER_BROKER_FOLDERS]

/** Every line of the `.ts` files under `folder`, with the file's repo path. */
function linesUnder(folder: string): { file: string; line: string }[] {
  return readdirSync(new URL(folder, ROOT), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .flatMap((name) => readFileSync(new URL(folder + name, ROOT), 'utf8').split('\n').map((line) => ({ file: folder + name, line: line.trim() })))
}

/** The lines of the broker folders that match, as `file: line`, one entry a match, sorted. */
const brokerHits = (pattern: RegExp): string[] =>
  BROKER_FOLDERS.flatMap(linesUnder).flatMap(({ file, line }) => (line.match(pattern) ?? []).map(() => `${file}: ${line}`)).sort()

test('the broker code names no writing HTTP method but the POST of the token request', () => {
  expect(brokerHits(/(['"`])(POST|PUT|PATCH|DELETE)\1/gi)).toEqual([
    // The token store's name for its failed write, not an HTTP method.
    "apps/server/src/wire/broker/token-store.ts: throw failed('put')",
    // The access token request; it places nothing.
    "packages/brokers/src/meritz/token.ts: method: 'POST',",
  ])
})

test('the broker code calls no helper named after a writing HTTP method', () => {
  expect(brokerHits(/\.(post|put|patch|delete)\(/gi)).toEqual([
    // A repository write to our own database.
    'apps/server/src/domain/broker/symbols.ts: if (ref) await deps.symbolRepo.put(deps.platform, ref)',
    // Map and Set entries forgotten.
    'apps/server/src/wire/broker/live.ts: const reopened = owed.delete(account.id)',
    'apps/server/src/wire/broker/live.ts: entries.delete(accountId)',
    'apps/server/src/wire/broker/live.ts: entries.delete(id)',
    'apps/server/src/wire/broker/live.ts: owed.delete(accountId)',
    // A repository write to our own database.
    'apps/server/src/wire/broker/read-watch.ts: await repos.brokerReadRepo.put(accountId, state)',
    // Map and Set entries forgotten.
    'apps/server/src/wire/broker/sessions.ts: cache.delete(accountId)',
    'apps/server/src/wire/broker/sessions.ts: opening.catch(() => { if (cache.get(account.id) === opening) cache.delete(account.id) })',
    'apps/server/src/wire/broker/sweeps.ts: refreshing.delete(mine)',
    'apps/server/src/wire/broker/sweeps.ts: void tail.then(() => { if (tails.get(accountId) === tail) tails.delete(accountId) })',
    // The token store keeps the token.
    "packages/brokers/src/fake/fake.ts: await deps.tokenStore.put({ token: 'fake-token', expiresAt: deps.now() + TOKEN_LIFE_MS })",
    'packages/brokers/src/meritz/token.ts: await deps.tokenStore.put(held)',
  ])
})

test('no server code outside the broker folders names the Meritz address', () => {
  const host = new URL(MERITZ_BASE_URL).hostname
  const found = linesUnder('apps/server/src/')
    .filter(({ file }) => !SERVER_BROKER_FOLDERS.some((folder) => file.startsWith(folder)))
    .filter(({ line }) => line.includes(host) || line.includes('MERITZ_BASE_URL'))
  expect(found).toEqual([])
})
