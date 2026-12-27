import { expect, test } from 'bun:test'
import { defaultRegistry } from '../src/registry'
import { meritzPlatform } from '../src/meritz/session'
import { fakeSockets, until } from './fake-socket'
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

test('a token request that fails reads as what it was, not as a refused login', async () => {
  const cases: [Omit<MeritzRoute, 'match'>, string, string][] = [
    [{ status: 401, body: { rsp_cd: 'EGW00103' } }, 'login', 'EGW00103'],
    [{ status: 503, body: null, text: '<html>down</html>' }, 'unreachable', 'http-503'],
    [{ status: 500, body: { rsp_cd: 'EGW09999' } }, 'refused', 'EGW09999'],
    [{ status: 200, body: {} }, 'unexpected', 'bad-token-answer'],
  ]
  for (const [route, reason, code] of cases) {
    const { s } = session([{ match: '/oauth2/token', ...route }])
    expect(await s.check()).toMatchObject({ ok: false, reason, code })
  }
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

const NOTICE = (acno: string, asno: string) => ({
  header: { tr_cd: 'ohhts_cntg_exst', tr_key: 'sample' },
  body: { iscd: 'TGL.OQ', symb: 'TGL', acno, asno, oder_date: '20261014', oder_no: '1741315', orgl_oder_no: '0', deal_cls_code: '2', rctf_cncl_cls_code: '1', aspr_prc: '.688', tlms_aspr_qty: '1', cntg_prc: '0.0000', cntg_qty: '0' },
})
const noop = { notice: () => {}, state: () => {}, trouble: () => {} }

async function live(stored: string, acno: string, asno: string) {
  const { WebSocket, sockets } = fakeSockets()
  const mf = meritzFetch([TOKEN, ESTIMATE, HOLDINGS, priced('0', { body: fixture('prices-aapl') })])
  const deps = fakeDeps({ fetch: mf.fetch, WebSocket })
  const s = meritzPlatform.open!({ ...ACCOUNT, accountNumber: stored }, deps)
  const seen: string[] = []
  const stream = s.notices!({ ...noop, notice: (n) => seen.push(n.orderNo) })
  await until(() => sockets.length === 1, 'a socket')
  sockets[0]!.open(); sockets[0]!.ack()
  return { s, sockets, stream, seen, deps, send: () => sockets[0]!.message(NOTICE(acno, asno)) }
}

test('check is unchecked until a notice, then match or mismatch', async () => {
  const ok = await live('1234567801', '12345678', '01')
  expect((await ok.s.check())).toMatchObject({ ok: true, accountNumber: 'unchecked' })
  ok.send()
  expect(ok.seen).toEqual(['1741315'])
  expect(await ok.s.check()).toMatchObject({ ok: true, accountNumber: 'match' })
  await ok.s.close()

  const eight = await live('12345678', '12345678', '01')
  eight.send()
  expect(await eight.s.check()).toMatchObject({ accountNumber: 'match' })
  await eight.s.close()

  const bad = await live('9999999901', '12345678', '01')
  bad.send()
  expect(await bad.s.check()).toMatchObject({ accountNumber: 'mismatch' })
  await bad.s.close()
})

test('the account is compared once per session and never logged', async () => {
  const t = await live('1234567801', '12345678', '01')
  t.send()
  t.sockets[0]!.message(NOTICE('00000000', '01'))
  expect(t.seen).toHaveLength(2)
  expect(await t.s.check()).toMatchObject({ accountNumber: 'match' })
  expect(t.deps.lines.filter((l) => l.includes('account number'))).toHaveLength(1)
  for (const l of t.deps.lines) { expect(l).not.toContain('12345678') }
  await t.s.close()
})

test('a notice with an empty acno does not decide the match: the next one with an acno does', async () => {
  const t = await live('1234567801', '12345678', '01')
  t.sockets[0]!.message(NOTICE('', ''))
  expect(t.seen).toHaveLength(1)
  expect(await t.s.check()).toMatchObject({ accountNumber: 'unchecked' })
  expect(t.deps.lines.filter((l) => l.includes('account number'))).toHaveLength(0)
  t.send()
  expect(t.seen).toHaveLength(2)
  expect(await t.s.check()).toMatchObject({ accountNumber: 'match' })
  expect(t.deps.lines.filter((l) => l.includes('account number'))).toHaveLength(1)
  await t.s.close()
})

test('a session without a WebSocket has no notices; close closes the stream and may repeat', async () => {
  expect(session([TOKEN]).s.notices).toBeUndefined()
  const t = await live('1234567801', '12345678', '01')
  await t.s.close()
  expect(t.sockets[0]!.closedByClient).toBe(true)
  await t.s.close()
  await t.stream.close()
})

test('a token the stream is refused with is renewed on the next connect', async () => {
  const { WebSocket, sockets } = fakeSockets()
  const mf = meritzFetch([
    { match: '/oauth2/token', body: { ...fixture('token'), access_token: 'TOKEN-ONE' } },
    { match: '/oauth2/token', body: { ...fixture('token'), access_token: 'TOKEN-TWO' } },
  ])
  const deps = fakeDeps({ fetch: mf.fetch, WebSocket })
  const s = meritzPlatform.open!(ACCOUNT, deps)
  const troubles: string[] = []
  s.notices!({ ...noop, trouble: (t) => troubles.push(`${t.code}:${t.detail}`) })
  await until(() => sockets.length === 1, 'a socket')
  sockets[0]!.open()
  expect(sockets[0]!.sent[0]).toContain('Bearer TOKEN-ONE')
  sockets[0]!.message({ rsp_cd: 'EGW00121', rsp_msg: 'token TOKEN-ONE not valid' })
  await until(() => sockets.length === 2, 'a second socket')
  sockets[1]!.open()
  expect(sockets[1]!.sent[0]).toContain('Bearer TOKEN-TWO')
  expect(troubles).toHaveLength(1)
  expect(troubles[0]).toStartWith('EGW00121:token ')
  expect(troubles[0]).toEndWith(' not valid')
  expect(troubles[0]).not.toContain('TOKEN-ONE')
  await s.close()
})

test('the default registry opens Meritz', () => {
  expect(typeof defaultRegistry().get('meritz')?.open).toBe('function')
})
