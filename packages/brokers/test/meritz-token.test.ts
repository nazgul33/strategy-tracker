import { expect, test } from 'bun:test'
import { MERITZ_BASE_URL } from '../src/meritz/info'
import { makeMeritzClient } from '../src/meritz/client'
import { makeTokenKeeper } from '../src/meritz/token'
import { ACCOUNT, fakeDeps, fixture, meritzFetch, T0, type MeritzRoute } from './meritz-fetch'

const TOKEN = { match: '/oauth2/token', body: fixture('token') }
const OK = { match: '/ping', body: { rsp_cd: '0000', data: { x: 1 } } }

test('issues a token with a form body and mac_address', async () => {
  const mf = meritzFetch([TOKEN])
  const deps = fakeDeps({ fetch: mf.fetch })
  const keeper = makeTokenKeeper(ACCOUNT, deps, MERITZ_BASE_URL)
  expect(await keeper.token()).toBe('TOKEN-AAAAAAAA-0001')
  expect(mf.calls).toHaveLength(1)
  const call = mf.calls[0]!
  expect(call.method).toBe('POST')
  expect(call.url.href).toBe(`${MERITZ_BASE_URL}/oauth2/token`)
  expect(call.headers.get('content-type')).toBe('application/x-www-form-urlencoded')
  expect(call.headers.get('mac_address')).toBe('00-11-22-33-44-55')
  expect(call.body).toBe('grant_type=client_credentials&client_id=APPKEY-1234567890&client_secret=SECRET-abcdefghijk&scope=login')
  expect(call.signal).not.toBeNull()
  expect(keeper.current()).toBe('TOKEN-AAAAAAAA-0001')
  expect(deps.stored.token).toEqual({ token: 'TOKEN-AAAAAAAA-0001', expiresAt: T0 + 43_200_000 })
  expect(deps.lines).toContain('token issued')
})

test('each form value goes through encodeURIComponent', async () => {
  const mf = meritzFetch([TOKEN])
  const keeper = makeTokenKeeper({ accountNumber: '1', credentials: { appKey: 'a b&c', appSecret: 'x=y/z', macAddress: 'm' } }, fakeDeps({ fetch: mf.fetch }), MERITZ_BASE_URL)
  await keeper.token()
  expect(mf.calls[0]!.body).toBe('grant_type=client_credentials&client_id=a%20b%26c&client_secret=x%3Dy%2Fz&scope=login')
})

test('reuses a stored token with one second left', async () => {
  const mf = meritzFetch([TOKEN, OK])
  const deps = fakeDeps({ fetch: mf.fetch })
  deps.stored.token = { token: 'OLD-TOKEN-XXXXXXXX', expiresAt: T0 + 1000 }
  await makeMeritzClient(ACCOUNT, deps).get('/ping', {})
  expect(mf.calls.map((c) => c.method)).toEqual(['GET'])
  expect(mf.calls[0]!.headers.get('authorization')).toBe('Bearer OLD-TOKEN-XXXXXXXX')
  expect(deps.lines).toContain('token reused')
  expect(deps.lines.join('\n')).not.toContain('OLD-TOKEN-XXXXXXXX')
})

test('a stored token whose end is now or past is asked for again', async () => {
  for (const expiresAt of [T0, T0 - 1000]) {
    const mf = meritzFetch([TOKEN, OK])
    const deps = fakeDeps({ fetch: mf.fetch })
    deps.stored.token = { token: 'OLD-TOKEN-XXXXXXXX', expiresAt }
    await makeMeritzClient(ACCOUNT, deps).get('/ping', {})
    expect(mf.calls.map((c) => c.method)).toEqual(['POST', 'GET'])
    expect(mf.calls[1]!.headers.get('authorization')).toBe('Bearer TOKEN-AAAAAAAA-0001')
    expect(deps.stored.token!.expiresAt).toBeGreaterThan(T0)
  }
})

test('the in-memory token is reused until its end, then one token request is sent', async () => {
  const mf = meritzFetch([TOKEN])
  const deps = fakeDeps({ fetch: mf.fetch })
  const keeper = makeTokenKeeper(ACCOUNT, deps, MERITZ_BASE_URL)
  await keeper.token()
  deps.clock.at = T0 + 43_200_000 - 1
  await keeper.token()
  expect(mf.calls).toHaveLength(1)
  deps.clock.at = T0 + 43_200_000
  await keeper.token()
  expect(mf.calls).toHaveLength(2)
})

test('a 12-hour token is reused by the next call', async () => {
  const mf = meritzFetch([TOKEN])
  const keeper = makeTokenKeeper(ACCOUNT, fakeDeps({ fetch: mf.fetch }), MERITZ_BASE_URL)
  await keeper.token()
  await keeper.token()
  expect(mf.calls).toHaveLength(1)
})

test('two reads with a 12-hour token send one token request', async () => {
  const mf = meritzFetch([TOKEN, OK])
  const client = makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch }))
  await client.get('/ping', {})
  await client.get('/ping', {})
  expect(mf.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'GET'])
})

test('expires_in as a numeric string', async () => {
  const mf = meritzFetch([{ match: '/oauth2/token', body: { ...fixture('token'), expires_in: '43200' } }])
  const deps = fakeDeps({ fetch: mf.fetch })
  await makeTokenKeeper(ACCOUNT, deps, MERITZ_BASE_URL).token()
  expect(deps.stored.token!.expiresAt).toBe(T0 + 43_200_000)
})

test('concurrent calls share one token request', async () => {
  const mf = meritzFetch([TOKEN])
  const keeper = makeTokenKeeper(ACCOUNT, fakeDeps({ fetch: mf.fetch }), MERITZ_BASE_URL)
  const tokens = await Promise.all([keeper.token(), keeper.token(), keeper.token()])
  expect(tokens).toEqual(['TOKEN-AAAAAAAA-0001', 'TOKEN-AAAAAAAA-0001', 'TOKEN-AAAAAAAA-0001'])
  expect(mf.calls).toHaveLength(1)
})

test('renew drops the stored and in-memory token and issues a new one', async () => {
  const mf = meritzFetch([TOKEN, { match: '/oauth2/token', body: { ...fixture('token'), access_token: 'TOKEN-BBBBBBBB-0002' } }])
  const deps = fakeDeps({ fetch: mf.fetch })
  const keeper = makeTokenKeeper(ACCOUNT, deps, MERITZ_BASE_URL)
  expect(await keeper.token()).toBe('TOKEN-AAAAAAAA-0001')
  const renewed = await Promise.all([keeper.renew(), keeper.renew()])
  expect(renewed).toEqual(['TOKEN-BBBBBBBB-0002', 'TOKEN-BBBBBBBB-0002'])
  expect(mf.calls).toHaveLength(2)
  expect(deps.stored.token!.token).toBe('TOKEN-BBBBBBBB-0002')
})

test('a refused token request is a login error', async () => {
  const mf = meritzFetch([{ match: '/oauth2/token', status: 500, body: { rsp_cd: 'EGW00116', rsp_msg: 'bad APPKEY-1234567890' } }])
  const err = await makeTokenKeeper(ACCOUNT, fakeDeps({ fetch: mf.fetch }), MERITZ_BASE_URL).token().catch((e: unknown) => e)
  expect(err).toMatchObject({ kind: 'login', code: 'EGW00116' })
  expect((err as Error).message).not.toContain('APPKEY-1234567890')
  expect((err as Error).message).toContain('EGW00116')
})

test('a failed issue is not remembered: the next call asks again', async () => {
  const mf = meritzFetch([{ match: '/oauth2/token', status: 500, body: { rsp_cd: 'EGW00116' } }, TOKEN])
  const keeper = makeTokenKeeper(ACCOUNT, fakeDeps({ fetch: mf.fetch }), MERITZ_BASE_URL)
  await expect(keeper.token()).rejects.toMatchObject({ kind: 'login' })
  expect(await keeper.token()).toBe('TOKEN-AAAAAAAA-0001')
})

const tokenError = async (route: Omit<MeritzRoute, 'match'>) => {
  const mf = meritzFetch([{ match: '/oauth2/token', ...route }])
  return makeTokenKeeper(ACCOUNT, fakeDeps({ fetch: mf.fetch }), MERITZ_BASE_URL).token().catch((e: unknown) => e)
}
const HTML = '<html>down</html>'

test('a token answer is login only when it speaks of the credentials', async () => {
  const cases: Omit<MeritzRoute, 'match'>[] = [
    { status: 400, body: { error: 'invalid_client' } },
    { status: 401, body: { rsp_cd: 'EGW00103' } },
    { status: 401, body: {} },
    { status: 403, body: { rsp_cd: 'EGW00103' } },
    { status: 500, body: { rsp_cd: 'EGW00103' } },
    { status: 500, body: { rsp_cd: 'EGW00116' } },
    { status: 200, body: { rsp_cd: 'EGW00103' } },
  ]
  for (const route of cases) expect([route, await tokenError(route)]).toMatchObject([route, { kind: 'login' }])
})

test('a token request that got no real answer is unreachable', async () => {
  const cases: [Omit<MeritzRoute, 'match'>, string][] = [
    [{ status: 503, body: null, text: HTML }, 'http-503'],
    [{ status: 200, body: null, text: HTML }, 'http-200'],
    [{ status: 401, body: null, text: HTML }, 'http-401'],
    [{ status: 429, body: {} }, 'http-429'],
    [{ status: 429, body: { rsp_cd: 'EGW09999' } }, 'EGW09999'],
    [{ status: 408, body: {} }, 'http-408'],
    [{ status: 500, body: {} }, 'http-500'],
    [{ status: 502, body: { message: 'bad gateway' } }, 'http-502'],
    [{ body: null, throws: new TypeError('fetch failed') }, 'network'],
  ]
  for (const [route, code] of cases) expect([route, await tokenError(route)]).toMatchObject([route, { kind: 'unreachable', code }])
})

test('any other token answer with a code is a refusal with that code', async () => {
  const cases: [Omit<MeritzRoute, 'match'>, string][] = [
    [{ status: 500, body: { rsp_cd: 'EGW00001' } }, 'EGW00001'],
    [{ status: 200, body: { rsp_cd: 'IGW50004' } }, 'IGW50004'],
    [{ status: 404, body: {} }, 'http-404'],
    // An unknown code may be a passing limit, whatever the status.
    [{ status: 403, body: { rsp_cd: 'EGW09999' } }, 'EGW09999'],
    [{ status: 401, body: { rsp_cd: 'EGW09999' } }, 'EGW09999'],
    [{ status: 403, body: { rsp_cd: 'L'.repeat(90), rsp_msg: 'no' } }, 'L'.repeat(32)],
  ]
  for (const [route, code] of cases) expect([route, await tokenError(route)]).toMatchObject([route, { kind: 'refused', code }])
})

test('a good answer without a usable token and without a code does not read', async () => {
  const bodies = [
    { expires_in: '604800' },
    { access_token: 'T-1234567890', expires_in: 'soon' },
    { access_token: 'T-1234567890', expires_in: '0' },
    { access_token: 'T-1234567890' },
  ]
  for (const body of bodies) expect(await tokenError({ body })).toMatchObject({ kind: 'parse', code: 'bad-token-answer' })
})

/** An instant as Meritz writes `expires_date`: the Korea-time clock, `YYYY-MM-DD HH:MM:SS`. */
const koreaText = (at: number) => new Date(at + 9 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
const answerUntil = (expiresDate: unknown) => ({ match: '/oauth2/token', body: { ...fixture('token'), expires_date: expiresDate } })

const storedExpiry = async (expiresDate: unknown) => {
  const mf = meritzFetch([answerUntil(expiresDate)])
  const deps = fakeDeps({ fetch: mf.fetch })
  await makeTokenKeeper(ACCOUNT, deps, MERITZ_BASE_URL).token()
  return deps.stored.token!.expiresAt
}

// A token that already lives comes back with `expires_in` 43200 again; only `expires_date` says when it ends.
test('an expires_date before now + expires_in is the expiry', async () => {
  const end = T0 + 7 * 3_600_000
  expect(await storedExpiry(koreaText(end))).toBe(end)
})

test('an expires_date after now + expires_in keeps now + expires_in', async () => {
  expect(await storedExpiry(koreaText(T0 + 43_200_000 + 1000))).toBe(T0 + 43_200_000)
})

test('an unreadable or missing expires_date keeps now + expires_in', async () => {
  const cases = [undefined, null, '', 'soon', 1_800_000_000]
  for (const value of cases) expect([value, await storedExpiry(value)]).toEqual([value, T0 + 43_200_000])
})

test('a token whose expires_date is past or now is not taken, and the next call asks again', async () => {
  for (const end of [T0 - 35_000, T0]) {
    const mf = meritzFetch([answerUntil(koreaText(end))])
    const deps = fakeDeps({ fetch: mf.fetch })
    const keeper = makeTokenKeeper(ACCOUNT, deps, MERITZ_BASE_URL)
    await expect(keeper.token()).rejects.toMatchObject({ kind: 'unreachable', code: 'token-not-ready' })
    expect(deps.stored.token).toBeNull()
    expect(keeper.current()).toBeNull()
    expect(deps.lines).not.toContain('token issued')
    await expect(keeper.token()).rejects.toMatchObject({ kind: 'unreachable', code: 'token-not-ready' })
    expect(mf.calls).toHaveLength(2)
  }
})

test('the message of a token that has already ended holds no token or key', async () => {
  const mf = meritzFetch([answerUntil(koreaText(T0 - 35_000))])
  const err = (await makeTokenKeeper(ACCOUNT, fakeDeps({ fetch: mf.fetch }), MERITZ_BASE_URL).token().catch((e: unknown) => e)) as Error
  expect(err.message).toBe('Meritz handed back a token that has already ended; a new one is not ready yet')
  for (const secret of ['TOKEN-AAAAAAAA-0001', 'APPKEY-1234567890', 'SECRET-abcdefghijk']) expect(err.message).not.toContain(secret)
})
