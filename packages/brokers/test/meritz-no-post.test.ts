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
const BROKER_FOLDERS = ['packages/brokers/src/', 'apps/server/src/wire/broker/', 'apps/server/src/domain/broker/']

test('the broker code names no writing HTTP method but the POST of the token request', () => {
  const found: string[] = []
  for (const folder of BROKER_FOLDERS) {
    for (const name of readdirSync(new URL(folder, ROOT), { recursive: true, encoding: 'utf8' })) {
      if (!name.endsWith('.ts')) continue
      for (const line of readFileSync(new URL(folder + name, ROOT), 'utf8').split('\n')) {
        const hits = line.match(/(['"`])(POST|PUT|PATCH|DELETE)\1/gi) ?? []
        for (let i = 0; i < hits.length; i++) found.push(`${folder}${name}: ${line.trim()}`)
      }
    }
  }
  expect(found.sort()).toEqual([
    // The token store's name for its failed write, not an HTTP method.
    "apps/server/src/wire/broker/token-store.ts: throw failed('put')",
    // The access token request; it places nothing.
    "packages/brokers/src/meritz/token.ts: method: 'POST',",
  ])
})
