import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeToken } from '../src/http/auth'
import { makeFakes, makeDeps, PASSWORD, SECRET } from './http-fakes'

describe('http auth', () => {
  test('wrong password 401 no cookie', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const res = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: 'nope' }), headers: { 'content-type': 'application/json' } })
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })
  test('right password sets cookie + token', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const res = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: { 'content-type': 'application/json' } })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.token).toBeTruthy()
    expect(res.headers.get('set-cookie')).toContain('st_session')
  })
  test('health is public', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const res = await app.request('/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })
  test('protected 401 without token', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const res = await app.request('/api/mr/runs')
    expect(res.status).toBe(401)
  })
  // Walks the app's own route table, so that a router mounted outside the middleware, or before it, is noticed.
  test('every route but login and health is 401 without a session', async () => {
    const app = createApp(makeDeps(makeFakes()))
    const guarded = app.routes
      .filter((r) => r.method !== 'ALL' && !['/api/login', '/api/health'].includes(r.path))
      .map((r) => [r.method, r.path.replace(/:\w+/g, '1')] as const)
    const open: string[] = []
    for (const [method, path] of guarded) {
      const res = await app.request(path, { method })
      if (res.status !== 401) open.push(`${method} ${path} ${res.status}`)
    }
    expect(open).toEqual([])
    const areas = new Set(guarded.map(([, path]) => path.split('/')[2]))
    expect([...areas]).toEqual(expect.arrayContaining(['mr', 'vr', 'ib', 'runs', 'vision-reviews', 'vision-samples', 'settings', 'notifications', 'captures', 'dashboard', 'price-bars', 'split-calendar', 'broker', 'trigger']))
  })
  test('protected 200 with cookie', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const lr = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: { 'content-type': 'application/json' } })
    const cookie = lr.headers.get('set-cookie')!
    const res = await app.request('/api/mr/runs', { headers: { Cookie: cookie.split(';')[0]! } })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
  })
  test('protected 200 with bearer', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const lr = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: { 'content-type': 'application/json' } })
    const body = await lr.json()
    const res = await app.request('/api/mr/runs', { headers: { Authorization: `Bearer ${body.token}` } })
    expect(res.status).toBe(200)
  })
  test('tampered token 401', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const lr = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: { 'content-type': 'application/json' } })
    const body = await lr.json()
    const token = body.token as string
    // flip a payload byte
    const parts = token.split('.')
    const arr = parts[0]!.split('')
    arr[0] = arr[0] === 'A' ? 'B' : 'A'
    const tampered = arr.join('') + '.' + parts[1]
    const res = await app.request('/api/mr/runs', { headers: { Authorization: `Bearer ${tampered}` } })
    expect(res.status).toBe(401)
  })
  // Each payload is a readable date in the future, so only the signature can refuse the token.
  test('a token whose signature is not the right one is 401', async () => {
    const app = createApp(makeDeps(makeFakes()))
    const status = async (token: string) => (await app.request('/api/mr/runs', { headers: { Authorization: `Bearer ${token}` } })).status
    const at = Date.now() + 60_000
    const good = makeToken(at, SECRET)
    const [payload, sig] = good.split('.') as [string, string]
    expect(await status(good)).toBe(200)
    const forged: [string, string][] = [
      ['one character changed', `${payload}.${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`],
      ['one character short', `${payload}.${sig.slice(0, -1)}`],
      ['one character long', `${payload}.${sig}0`],
      ['made up', `${payload}.x`],
      ['missing', payload],
      ['empty', `${payload}.`],
      ['of another date', `${makeToken(at + 60_000, SECRET).split('.')[0]}.${sig}`],
      ['made with another secret', makeToken(at, `${SECRET}x`)],
    ]
    for (const [name, token] of forged) expect(await status(token), name).toBe(401)
  })
  test('expired token 401', async () => {
    const token = makeToken(Date.now() - 1000, SECRET)
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const res = await app.request('/api/mr/runs', { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(401)
  })
})
