import { expect, test } from 'bun:test'
import { defaultRegistry } from '../src/registry'
import { meritzPlatform } from '../src/meritz/session'
import { ACCOUNT, fakeDeps, fixture, meritzFetch, type MeritzRoute } from './meritz-fetch'

const TOKEN: MeritzRoute = { match: '/oauth2/token', body: fixture('token') }
const ESTIMATE: MeritzRoute = { match: '/trading/v1/overseas/orders/estimate', body: fixture('estimate') }
const HOLDINGS: MeritzRoute = { match: '/accounts/v1/me/overseas/holdings', body: fixture('holdings-mixed') }
const PRICES = '/market/v1/overseas/prices'

const priced = (delayed: '0' | '1', answer: Partial<MeritzRoute>): MeritzRoute => ({
  match: (url) => url.pathname === PRICES && url.searchParams.get('dely_rltm_cls_code') === delayed,
  body: null,
  ...answer,
})
const exchange = (code: string, answer: Partial<MeritzRoute>): MeritzRoute => ({
  match: (url) => url.pathname === PRICES && url.searchParams.get('mrkt_cls_code') === code,
  body: null,
  ...answer,
})

function session(routes: MeritzRoute[]) {
  const mf = meritzFetch(routes)
  const deps = fakeDeps({ fetch: mf.fetch })
  return { s: meritzPlatform.open!(ACCOUNT, deps), mf, deps }
}

test('a working account', async () => {
  const { s, mf } = session([TOKEN, ESTIMATE, HOLDINGS, priced('0', { body: fixture('prices-aapl') })])
  expect(await s.check()).toEqual({ ok: true, accountNumber: 'unchecked', usdOrderable: 100_000_000n, holdings: 2, prices: 'realtime' })
  expect(mf.calls.map((c) => c.url.pathname)).toEqual(['/oauth2/token', '/trading/v1/overseas/orders/estimate', '/accounts/v1/me/overseas/holdings', PRICES])
})

test('delayed prices', async () => {
  const { s } = session([
    TOKEN, ESTIMATE, HOLDINGS,
    priced('0', { status: 500, body: { rsp_cd: 'IGW50002', rsp_msg: 'not allowed' } }),
    priced('1', { body: fixture('prices-aapl') }),
  ])
  expect(await s.check()).toMatchObject({ ok: true, prices: 'delayed' })
})

test('unknown prices', async () => {
  const { s } = session([TOKEN, ESTIMATE, HOLDINGS, priced('0', { body: fixture('prices-empty') }), priced('1', { body: fixture('prices-empty') })])
  expect(await s.check()).toMatchObject({ ok: true, prices: 'unknown' })
})

test('a refused login', async () => {
  const { s, mf } = session([{ match: '/oauth2/token', status: 500, body: { rsp_cd: 'EGW00103', rsp_msg: 'bad app key' } }])
  expect(await s.check()).toMatchObject({ ok: false, reason: 'login', code: 'EGW00103' })
  expect(mf.calls.map((c) => c.url.pathname)).toEqual(['/oauth2/token'])
})

test('unreachable', async () => {
  const { s } = session([TOKEN, { match: ESTIMATE.match, body: null, throws: new TypeError('fetch failed') }])
  expect(await s.check()).toMatchObject({ ok: false, reason: 'unreachable', code: 'network' })
})

test('a refused read is refused and a parse error is unexpected', async () => {
  const refused = session([TOKEN, { match: ESTIMATE.match, status: 500, body: { rsp_cd: 'IGW50004', rsp_msg: 'missing' } }])
  expect(await refused.s.check()).toMatchObject({ ok: false, reason: 'refused', code: 'IGW50004' })
  const rows = (fixture('holdings-mixed').data as Record<string, unknown>[]).map((r) => ({ ...r, rmnd_dqty: 'x' }))
  const parse = session([TOKEN, ESTIMATE, { match: HOLDINGS.match, body: { data: rows, rsp_cd: '5766', tr_cont: '0' } }])
  expect(await parse.s.check()).toMatchObject({ ok: false, reason: 'unexpected', code: 'bad-shares' })
})

test('any other throw is unexpected: error', async () => {
  // the client turns every thrown fetch into a BrokerError; a throw from the token store is not one of its errors
  const mf = meritzFetch([TOKEN, ESTIMATE])
  const deps = fakeDeps({ fetch: mf.fetch, tokenStore: { get: async () => { throw new Error('store down') }, put: async () => undefined, clear: async () => undefined } })
  expect(await meritzPlatform.open!(ACCOUNT, deps).check()).toMatchObject({ ok: false, reason: 'unexpected', code: 'error', detail: 'store down' })
})

test('the detail is masked and cut to 300 characters', async () => {
  const echo = `${ACCOUNT.credentials.appKey} ${ACCOUNT.accountNumber} ${'x'.repeat(400)}`
  const { s } = session([TOKEN, { match: ESTIMATE.match, status: 500, body: { rsp_cd: 'IGW50004', rsp_msg: echo } }])
  const check = await s.check()
  if (check.ok) throw new Error('expected a failure')
  expect(check.detail.length).toBeLessThanOrEqual(300)
  expect(check.detail).not.toContain(ACCOUNT.credentials.appKey!)
  expect(check.detail).not.toContain(ACCOUNT.accountNumber)
})

test('resolve: the first exchange with a hit answers, every probe is delayed', async () => {
  const { s, mf } = session([
    TOKEN,
    exchange('OQ', { body: fixture('prices-empty') }),
    exchange('NY', { body: { ...fixture('prices-aapl'), data: { iscd: 'KO' } } }),
  ])
  expect(await s.resolve(' ko ')).toEqual({ ticker: 'KO', orderExchange: '0321', priceExchange: 'NY' })
  const probes = mf.calls.filter((c) => c.url.pathname === PRICES)
  expect(probes.map((c) => c.url.searchParams.get('mrkt_cls_code'))).toEqual(['OQ', 'NY'])
  for (const c of probes) {
    expect(c.url.searchParams.get('dely_rltm_cls_code')).toBe('1')
    expect(c.url.searchParams.get('iscd')).toBe('KO')
    expect(c.url.searchParams.get('mrkt_div_code')).toBe('OV')
  }
})

test('resolve: all three empty is null', async () => {
  const { s, mf } = session([TOKEN, { match: PRICES, body: fixture('prices-empty') }])
  expect(await s.resolve('NOPE')).toBeNull()
  expect(mf.calls.filter((c) => c.url.pathname === PRICES).map((c) => c.url.searchParams.get('mrkt_cls_code'))).toEqual(['OQ', 'NY', 'AX'])
})

test('resolve: a refused probe is a miss, an unreachable one is thrown', async () => {
  const miss = session([TOKEN, exchange('OQ', { status: 500, body: { rsp_cd: 'IGW50002', rsp_msg: 'no' } }), exchange('NY', { body: fixture('prices-aapl') })])
  expect(await miss.s.resolve('AAPL')).toMatchObject({ priceExchange: 'NY' })
  const down = session([TOKEN, { match: PRICES, body: null, throws: new TypeError('fetch failed') }])
  await expect(down.s.resolve('AAPL')).rejects.toMatchObject({ kind: 'unreachable' })
})

test('the session reads through the same client', async () => {
  const { s } = session([TOKEN, ESTIMATE])
  expect(await s.cash()).toEqual({ usdOrderable: 100_000_000n })
})

test('the default registry opens Meritz', () => {
  expect(typeof defaultRegistry().get('meritz')?.open).toBe('function')
})
