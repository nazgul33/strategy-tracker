import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeLiveSettings, type LiveSettings } from '../src/wire/live-settings'
import { makeFakes, makeDeps, json, loginAs } from './http-fakes'

const KEY = 'sk-LONGSECRETKEY-9c2e'
const okReply = () => new Response(JSON.stringify({ data: [{ id: 'm2' }, { id: 'm1' }] }), { status: 200 })

async function setup(opts: { env?: { visionBaseUrl?: string; visionApiKey?: string }; timeoutMs?: number; reply?: () => Promise<Response> | Response } = {}) {
  const f = makeFakes()
  const deps = makeDeps(f)
  const calls: Array<{ url: string; auth: string | null }> = []
  const saved: number[] = []
  deps.settingsSaved = async () => { saved.push(1) }
  const live = makeLiveSettings({ settingsRepo: f.repos.settingsRepo, env: { ...opts.env, digestLang: 'en' } })
  deps.live = opts.timeoutMs === undefined ? live : ({ ...live, vision: async () => ({ ...(await live.vision()), timeoutMs: opts.timeoutMs! }) } satisfies LiveSettings)
  deps.visionFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init.headers).get('authorization') })
    return opts.reply ? opts.reply() : okReply()
  }) as unknown as typeof fetch
  const app = createApp(deps)
  const auth = await loginAs(app)
  const post = (body?: unknown) => app.request('/api/settings/vision-models', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers: { ...json, ...auth } })
  return { f, deps, app, auth, post, calls, saved }
}

describe('POST /api/settings/vision-models', () => {
  test('needs a signed-in session', async () => {
    const { app, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1' } })
    expect((await app.request('/api/settings/vision-models', { method: 'POST', body: '{}', headers: json })).status).toBe(401)
    expect(calls).toEqual([])
  })

  test('with no URL anywhere: not-configured, and no call', async () => {
    const { post, calls } = await setup()
    const res = await post({})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: false, reason: 'not-configured' })
    expect(calls).toEqual([])
  })

  test('the URL and key in effect are used, and no model is needed', async () => {
    const { f, post, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionApiKey: 'env-key' } })
    f.settings.visionBaseUrl = 'http://db/v1'
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, models: ['m1', 'm2'] })
    expect(calls).toEqual([{ url: 'http://db/v1/models', auth: 'Bearer env-key' }])
  })

  test("typed values override after the save's trimming; an empty key keeps the one in effect", async () => {
    const { post, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionApiKey: 'env-key' } })
    await post({ visionBaseUrl: '  http://typed/v1//  ', visionApiKey: ' typed-key ' })
    await post({ visionApiKey: '' })
    expect(calls).toEqual([
      { url: 'http://typed/v1/models', auth: 'Bearer typed-key' },
      { url: 'http://env/v1/models', auth: 'Bearer env-key' },
    ])
  })

  test("an explicit '' URL falls to the environment", async () => {
    const { f, post, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1' } })
    f.settings.visionBaseUrl = 'http://db/v1'
    await post({ visionBaseUrl: '' })
    expect(calls.map((c) => c.url)).toEqual(['http://env/v1/models'])
  })

  test("an explicit '' URL with no environment value is not-configured", async () => {
    const { f, post, calls } = await setup()
    f.settings.visionBaseUrl = 'http://db/v1'
    expect(await (await post({ visionBaseUrl: '' })).json()).toEqual({ ok: false, reason: 'not-configured' })
    expect(calls).toEqual([])
  })

  test('a typed, stored or environment key never appears in the answer', async () => {
    const reply = () => new Response(JSON.stringify({ error: { message: `invalid key ${KEY}` } }), { status: 401 })
    for (const kind of ['typed', 'stored', 'env'] as const) {
      const { f, post, calls } = await setup({ env: { visionBaseUrl: 'http://env/v1', ...(kind === 'env' ? { visionApiKey: KEY } : {}) }, reply })
      if (kind === 'stored') f.settings.visionApiKey = KEY
      const text = await (await post(kind === 'typed' ? { visionApiKey: KEY } : {})).text()
      expect(calls[0]!.auth).toBe(`Bearer ${KEY}`)
      expect(JSON.parse(text)).toEqual({ ok: false, reason: 'http', detail: 'http 401: invalid key sk-L....9c2e' })
      expect(text).not.toContain(KEY)
    }
  })

  test('a typed key the server lists as a model is not in the answer', async () => {
    const reply = () => new Response(JSON.stringify({ data: [{ id: KEY }, { id: 'm1' }] }), { status: 200 })
    const { post } = await setup({ env: { visionBaseUrl: 'http://env/v1' }, reply })
    const text = await (await post({ visionApiKey: KEY })).text()
    expect(JSON.parse(text)).toEqual({ ok: true, models: ['m1'] })
    expect(text).not.toContain(KEY)
  })

  test('a fetch that never answers is a timeout within the limit in effect', async () => {
    const { post } = await setup({ env: { visionBaseUrl: 'http://env/v1' }, timeoutMs: 60, reply: () => new Promise<Response>(() => {}) })
    const t0 = Date.now()
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: false, reason: 'timeout', detail: 'vision timed out' })
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  test('it writes nothing and calls no save hook', async () => {
    const { f, post, saved } = await setup({ env: { visionBaseUrl: 'http://env/v1' } })
    f.settings.visionModel = 'stored'
    const writes: string[] = []
    const repo = f.repos.settingsRepo
    for (const k of ['set', 'setMany', 'remove'] as const) {
      const orig = repo[k] as (...a: any[]) => Promise<void>
      ;(repo as any)[k] = async (...a: any[]) => { writes.push(k); return orig(...a) }
    }
    await post({ visionBaseUrl: 'http://typed', visionApiKey: 'k' })
    expect(writes).toEqual([])
    expect(f.settings).toEqual({ visionModel: 'stored' })
    expect(saved).toEqual([])
  })

  test('a failed settings read is the usual 500', async () => {
    const { f, post } = await setup({ env: { visionBaseUrl: 'http://env/v1' } })
    f.repos.settingsRepo.getAll = async () => { throw new Error('db down') }
    const keep = console.error
    console.error = () => {}
    try {
      const res = await post({})
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'internal' })
    } finally { console.error = keep }
  })
})
