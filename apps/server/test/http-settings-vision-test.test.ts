import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeLiveSettings, type LiveSettings } from '../src/wire/live-settings'
import { makeFakes, makeDeps, json, loginAs } from './http-fakes'

type Call = { url: string; model: string; auth: string | null; body: any }
const okReply = (model = 'served-m') => new Response(JSON.stringify({ model, choices: [{ message: { content: 'OK' } }] }), { status: 200 })

async function setup(opts: { env?: { visionBaseUrl?: string; visionModel?: string; visionApiKey?: string }; timeoutMs?: number; reply?: () => Promise<Response> | Response } = {}) {
  const f = makeFakes()
  const deps = makeDeps(f)
  const calls: Call[] = []
  const saved: number[] = []
  deps.settingsSaved = async () => { saved.push(1) }
  const live = makeLiveSettings({ settingsRepo: f.repos.settingsRepo, env: { ...opts.env, digestLang: 'en' } })
  deps.live = opts.timeoutMs === undefined ? live : ({ ...live, vision: async () => ({ ...(await live.vision()), timeoutMs: opts.timeoutMs! }) } satisfies LiveSettings)
  deps.visionFetch = (async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    calls.push({ url, model: JSON.parse(String(init.body)).model, auth: headers.get('authorization'), body: JSON.parse(String(init.body)) })
    return opts.reply ? opts.reply() : okReply()
  }) as unknown as typeof fetch
  const app = createApp(deps)
  const auth = await loginAs(app)
  const post = (body?: unknown) => app.request('/api/settings/vision-test', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers: { ...json, ...auth } })
  return { f, deps, app, auth, post, calls, saved }
}

describe('POST /api/settings/vision-test', () => {
  test('needs a signed-in session', async () => {
    const { app } = await setup()
    expect((await app.request('/api/settings/vision-test', { method: 'POST', body: '{}', headers: json })).status).toBe(401)
  })

  test('with no URL or model after merging: not-configured, and no call', async () => {
    const { post, calls } = await setup()
    const res = await post({})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: false, reason: 'not-configured' })
    expect((await (await post({ visionBaseUrl: 'http://h/v1' })).json())).toEqual({ ok: false, reason: 'not-configured' })
    expect((await (await post({ visionModel: 'm' })).json())).toEqual({ ok: false, reason: 'not-configured' })
    expect(calls).toEqual([])
  })

  test('a body that is not JSON reads as empty', async () => {
    const { app, auth, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'env-model' } })
    const res = await app.request('/api/settings/vision-test', { method: 'POST', body: 'nope', headers: { ...json, ...auth } })
    expect((await res.json()).ok).toBe(true)
    expect(calls.map((c) => c.url)).toEqual(['http://env/v1/chat/completions'])
  })

  test('the in-effect values are used: stored over environment, the key as a bearer', async () => {
    const { f, post, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'env-model', visionApiKey: 'env-key' } })
    f.settings.visionModel = 'db-model'
    const body = await (await post()).json()
    expect(body).toMatchObject({ ok: true, model: 'served-m' })
    expect(typeof body.ms).toBe('number')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ url: 'http://env/v1/chat/completions', model: 'db-model', auth: 'Bearer env-key' })
    expect(calls[0]!.body.max_tokens).toBe(5)
  })

  test('typed values override the in-effect ones after the save normalisation; an absent field keeps the in-effect value', async () => {
    const { f, post, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'env-model', visionApiKey: 'env-key' } })
    f.settings.visionBaseUrl = 'http://db/v1'
    await post({ visionBaseUrl: '  http://typed/v1//  ', visionModel: ' typed-model ', visionApiKey: ' typed-key ' })
    await post({})
    await post({ visionApiKey: '' })
    expect(calls.map((c) => [c.url, c.model, c.auth])).toEqual([
      ['http://typed/v1/chat/completions', 'typed-model', 'Bearer typed-key'],
      ['http://db/v1/chat/completions', 'env-model', 'Bearer env-key'],
      ['http://db/v1/chat/completions', 'env-model', 'Bearer env-key'],
    ])
  })

  test("an explicit '' (or null, blanks) for the URL or model means no override, as a save would: the environment applies", async () => {
    const { f, post, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'env-model' } })
    f.settings.visionBaseUrl = 'http://db/v1'
    f.settings.visionModel = 'db-model'
    await post({ visionBaseUrl: '', visionModel: '   ' })
    await post({ visionBaseUrl: null, visionModel: null })
    await post({ visionBaseUrl: '', visionModel: 'typed-model' })
    expect(calls.map((c) => [c.url, c.model])).toEqual([
      ['http://env/v1/chat/completions', 'env-model'],
      ['http://env/v1/chat/completions', 'env-model'],
      ['http://env/v1/chat/completions', 'typed-model'],
    ])
  })

  test("an explicit '' with no environment value is not-configured, and no call is made", async () => {
    const { f, post, calls } = await setup()
    f.settings.visionBaseUrl = 'http://db/v1'
    f.settings.visionModel = 'db-model'
    expect(await (await post({ visionModel: '' })).json()).toEqual({ ok: false, reason: 'not-configured' })
    expect(await (await post({ visionBaseUrl: '' })).json()).toEqual({ ok: false, reason: 'not-configured' })
    expect(calls).toEqual([])
  })

  test('a stored or environment key is masked in the detail too', async () => {
    const key = 'sk-LONGSECRETKEY-9c2e'
    const reply = () => new Response(JSON.stringify({ error: { message: `invalid key ${key}` } }), { status: 401 })
    for (const kind of ['env', 'stored'] as const) {
      const { f, post } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'm', ...(kind === 'env' ? { visionApiKey: key } : {}) }, reply })
      if (kind === 'stored') f.settings.visionApiKey = key
      const text = await (await post({})).text()
      expect(JSON.parse(text)).toEqual({ ok: false, reason: 'http', detail: 'http 401: invalid key sk-L....9c2e' })
      expect(text).not.toContain(key)
    }
  })

  test('a typed key works with no stored key and is never stored or answered', async () => {
    const { f, post, calls, saved } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'm' } })
    const res = await post({ visionApiKey: 'sk-typed-secret-key' })
    const text = await res.text()
    expect(calls[0]!.auth).toBe('Bearer sk-typed-secret-key')
    expect(text).not.toContain('sk-typed-secret-key')
    expect(f.settings).toEqual({})
    expect(saved).toEqual([])
    await post({})
    expect(calls[1]!.auth).toBeNull()
  })

  test('a refusal is http with the masked one-line detail, status 200', async () => {
    const key = 'sk-LONGSECRETKEY-9c2e'
    const { post } = await setup({
      env: { visionBaseUrl: 'http://env/v1', visionModel: 'm' },
      reply: () => new Response(JSON.stringify({ error: { message: `invalid key ${key}` } }), { status: 401 }),
    })
    const res = await post({ visionApiKey: key })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ ok: false, reason: 'http', detail: 'http 401: invalid key sk-L....9c2e' })
  })

  test('a 200 that is not JSON is incompatible', async () => {
    const { post } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'm' }, reply: () => new Response('<html>', { status: 200 }) })
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'incompatible', detail: 'response body not json' })
  })

  test('a fetch that never answers is a timeout within the limit in effect', async () => {
    const { deps, post } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'm' }, timeoutMs: 60 })
    deps.visionFetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch
    const t0 = Date.now()
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: false, reason: 'timeout', detail: 'vision timed out' })
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  test('it writes nothing, sends nothing and calls no save hook', async () => {
    const { f, post, saved } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'm' } })
    f.settings.visionModel = 'stored'
    const writes: string[] = []
    const repo = f.repos.settingsRepo
    for (const k of ['set', 'setMany', 'remove'] as const) {
      const orig = repo[k] as (...a: any[]) => Promise<void>
      ;(repo as any)[k] = async (...a: any[]) => { writes.push(k); return orig(...a) }
    }
    await post({ visionBaseUrl: 'http://typed', visionModel: 'typed', visionApiKey: 'k' })
    expect(writes).toEqual([])
    expect(f.settings).toEqual({ visionModel: 'stored' })
    expect(saved).toEqual([])
  })

  test('a failed settings read is the usual 500', async () => {
    const { f, app, auth } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'm' } })
    f.repos.settingsRepo.getAll = async () => { throw new Error('db down') }
    const keep = console.error
    console.error = () => {}
    try {
      const res = await app.request('/api/settings/vision-test', { method: 'POST', body: '{}', headers: { ...json, ...auth } })
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'internal' })
    } finally { console.error = keep }
  })
})
