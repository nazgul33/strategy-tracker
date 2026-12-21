import { afterEach, expect, test } from 'bun:test'
import { makeMeritzClient } from '../src/meritz/client'
import { clean, makeMasker } from '../src/meritz/http'
import { ACCOUNT, fakeDeps, fixture, meritzFetch, type MeritzRoute } from './meritz-fetch'

const TOKEN: MeritzRoute = { match: '/oauth2/token', body: fixture('token') }
const TOKEN_2: MeritzRoute = { match: '/oauth2/token', body: { ...fixture('token'), access_token: 'TOKEN-BBBBBBBB-0002' } }
const OK: MeritzRoute = { match: '/ping', body: { rsp_cd: '0000', data: { x: 1 } } }
const SECRETS = ['APPKEY-1234567890', 'SECRET-abcdefghijk', 'TOKEN-AAAAAAAA-0001', '12345678']

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const rejection = (p: Promise<unknown>) => p.then(() => { throw new Error('expected a rejection') }, (e: unknown) => e as Error)

test('sends authorization and mac_address on every call', async () => {
  const mf = meritzFetch([TOKEN, OK])
  const client = makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch }))
  await client.get('/ping', {})
  await client.get('/ping', {})
  const gets = mf.calls.filter((c) => c.method === 'GET')
  expect(gets).toHaveLength(2)
  for (const c of gets) {
    expect(c.headers.get('authorization')).toBe('Bearer TOKEN-AAAAAAAA-0001')
    expect(c.headers.get('mac_address')).toBe('00-11-22-33-44-55')
    expect(c.signal).not.toBeNull()
  }
})

test('the query is encoded with encodeURIComponent, a space as %20', async () => {
  const mf = meritzFetch([TOKEN, OK])
  await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', { 'a b': 'c d&e', k: 'v' })
  expect(mf.calls[1]!.url.search).toBe('?a%20b=c%20d%26e&k=v')
})

test('a revoked token is renewed once and the read retried', async () => {
  const mf = meritzFetch([TOKEN, TOKEN_2, { match: '/ping', status: 500, body: fixture('error-egw00121') }, OK])
  const body = await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {})
  expect(body).toMatchObject({ rsp_cd: '0000', data: { x: 1 } })
  expect(mf.calls.filter((c) => c.method === 'POST')).toHaveLength(2)
  const gets = mf.calls.filter((c) => c.method === 'GET')
  expect(gets.map((c) => c.headers.get('authorization'))).toEqual(['Bearer TOKEN-AAAAAAAA-0001', 'Bearer TOKEN-BBBBBBBB-0002'])
})

test('a token revoked twice is a login error after exactly two token requests and two reads', async () => {
  const revoked: MeritzRoute = { match: '/ping', status: 500, body: fixture('error-egw00121') }
  const mf = meritzFetch([TOKEN, TOKEN_2, revoked])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'login', code: 'EGW00121' })
  expect(mf.calls.filter((c) => c.method === 'POST')).toHaveLength(2)
  expect(mf.calls.filter((c) => c.method === 'GET')).toHaveLength(2)
})

test('a thrown TypeError is unreachable: network', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', body: null, throws: new TypeError('fetch failed') }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'unreachable', code: 'network' })
})

test('a TimeoutError is unreachable: timeout', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', body: null, throws: new DOMException('t', 'TimeoutError') }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'unreachable', code: 'timeout' })
})

test('a body that is not JSON is unreachable: http-<status>', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', status: 502, body: null, text: '<html>Bad gateway</html>' }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'unreachable', code: 'http-502' })
})

test('a refused read carries the answer code', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', status: 500, body: fixture('error-igw50024') }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'refused', code: 'IGW50024' })
})

test('a non-2xx answer without a code is refused: http-<status>', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', status: 400, body: { rsp_msg: 'nope' } }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'refused', code: 'http-400' })
})

test('NUL bytes in rsp_cd do not fail a 200', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', body: { rsp_cd: '00\u000000', data: { x: 1 } } }])
  const body = await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {})
  expect(body.data).toEqual({ x: 1 })
})

test('NUL bytes in the rsp_cd of an error are stripped from its code', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', status: 500, body: { rsp_cd: ' IGW\u000050024 ' } }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'refused', code: 'IGW50024' })
})

test('a number is a code too, and a long code is cut to 32 characters', async () => {
  expect(clean(5762)).toBe('5762')
  expect(clean(null)).toBe('')
  expect(clean({})).toBe('')
  const long = 'E'.repeat(80)
  const mf = meritzFetch([TOKEN, { match: '/ping', status: 500, body: { rsp_cd: long, rsp_msg: 'no' } }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err).toMatchObject({ kind: 'refused', code: 'E'.repeat(32) })
  const num = meritzFetch([TOKEN, { match: '/ping', status: 500, body: { rsp_cd: 50024 } }])
  expect(await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: num.fetch })).get('/ping', {}))).toMatchObject({ kind: 'refused', code: '50024' })
})

test('error details and log lines are masked', async () => {
  const echo = 'APPKEY-1234567890 SECRET-abcdefghijk TOKEN-AAAAAAAA-0001 12345678'
  const mf = meritzFetch([TOKEN, { match: '/ping', status: 500, body: { rsp_cd: 'IGW50004', rsp_msg: echo, rsp_sub_msg: echo } }])
  const deps = fakeDeps({ fetch: mf.fetch })
  const client = makeMeritzClient(ACCOUNT, deps)
  const err = await rejection(client.get('/ping', {}))
  client.log(`debug ${echo}`)
  for (const s of SECRETS) {
    expect(err.message).not.toContain(s)
    for (const line of deps.lines) expect(line).not.toContain(s)
  }
  expect(err.message).toContain('IGW50004')
  expect(deps.lines.at(-1)).toContain('debug')
})

test('the account number is replaced whole by **** and its last 4 digits, the other secrets by maskSecrets', () => {
  const account = { ...ACCOUNT, accountNumber: '9988776655' }
  const mask = makeMasker(account, () => 'TOKEN-AAAAAAAA-0001')
  const out = mask('acct 9988776655 key APPKEY-1234567890 token TOKEN-AAAAAAAA-0001 again 9988776655')
  expect(out).toBe('acct ****6655 key APPK....7890 token TOKE....0001 again ****6655')
  expect(out).not.toContain('998877')
  expect(makeMasker({ ...ACCOUNT, accountNumber: '' }, () => null)('nothing 12 here')).toBe('nothing 12 here')
  expect(makeMasker({ ...ACCOUNT, accountNumber: '123' }, () => null)('a 123 b')).toBe('a **** b')
})

test('a thrown fetch message is masked too', async () => {
  const mf = meritzFetch([TOKEN, { match: '/ping', body: null, throws: new TypeError('connect to 12345678 with TOKEN-AAAAAAAA-0001 failed') }])
  const err = await rejection(makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {}))
  expect(err.message).not.toContain('12345678')
  expect(err.message).not.toContain('TOKEN-AAAAAAAA-0001')
})

test('pacing: one sleep of 120 ms before each request but the first', async () => {
  const mf = meritzFetch([TOKEN, OK])
  const deps = fakeDeps({ fetch: mf.fetch })
  const client = makeMeritzClient(ACCOUNT, deps)
  await client.get('/ping', {})
  await client.get('/ping', {})
  await client.get('/ping', {})
  expect(deps.sleeps).toEqual([120, 120, 120])
})

test('pacing: no sleep when the pace has already passed, a shorter sleep for what is left', async () => {
  const mf = meritzFetch([TOKEN, OK])
  const deps = fakeDeps({ fetch: mf.fetch })
  const client = makeMeritzClient(ACCOUNT, deps)
  await client.get('/ping', {})
  deps.clock.at += 500
  await client.get('/ping', {})
  deps.clock.at += 20
  await client.get('/ping', {})
  expect(deps.sleeps).toEqual([120, 100])
})

test('the client never reads globalThis.fetch', async () => {
  globalThis.fetch = (() => { throw new Error('globalThis.fetch was read') }) as unknown as typeof fetch
  const mf = meritzFetch([TOKEN, OK])
  const body = await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).get('/ping', {})
  expect(body.rsp_cd).toBe('0000')
})
