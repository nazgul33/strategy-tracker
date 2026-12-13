import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeLiveSettings } from '../src/wire/live-settings'
import { makeFakes, makeDeps, json, loginAs } from './http-fakes'

async function setup(opts: { env?: { visionBaseUrl?: string; visionModel?: string; visionApiKey?: string } } = {}) {
  const f = makeFakes()
  const deps = makeDeps(f)
  const saved: number[] = []
  deps.settingsSaved = async () => { saved.push(1) }
  deps.live = makeLiveSettings({ settingsRepo: f.repos.settingsRepo, env: { ...opts.env, digestLang: 'en' } })
  const app = createApp(deps)
  const auth = await loginAs(app)
  const put = (body: unknown) => app.request('/api/settings', { method: 'PUT', body: JSON.stringify(body), headers: { ...json, ...auth } })
  const get = async () => (await app.request('/api/settings', { headers: auth })).json()
  return { f, app, auth, put, get, saved }
}

describe('PUT /api/settings: clearing deletes the override', () => {
  test("an empty or null visionBaseUrl, visionModel or digestLang deletes its row; '' on a key keeps it, null deletes it", async () => {
    const { f, put } = await setup()
    f.settings.visionBaseUrl = 'http://db/v1'
    f.settings.visionModel = 'db-model'
    f.settings.digestLang = 'ko'
    f.settings.visionApiKey = 'sk-1'
    expect((await put({ visionBaseUrl: '', visionModel: null, digestLang: '', visionApiKey: '' })).status).toBe(200)
    expect(f.settings).toEqual({ visionApiKey: 'sk-1' })
    f.settings.digestLang = 'ko'
    expect((await put({ digestLang: null })).status).toBe(200)
    expect(f.settings).toEqual({ visionApiKey: 'sk-1' })
    expect((await put({ visionApiKey: null })).status).toBe(200)
    expect(f.settings).toEqual({})
  })

  test('a whitespace-only value is an empty one', async () => {
    const { f, put } = await setup()
    f.settings.visionModel = 'm'
    f.settings.visionApiKey = 'sk-1'
    await put({ visionModel: '   ', visionApiKey: '  ' })
    expect(f.settings).toEqual({ visionApiKey: 'sk-1' })
  })

  test('values are trimmed and the URL loses its trailing slashes', async () => {
    const { f, put } = await setup()
    await put({ visionBaseUrl: '  http://h/v1//  ', visionModel: ' m ', visionApiKey: ' sk-2 ', digestLang: ' ko ' })
    expect(f.settings).toEqual({ visionBaseUrl: 'http://h/v1', visionModel: 'm', visionApiKey: 'sk-2', digestLang: 'ko' })
  })

  test('a field the body lacks is untouched', async () => {
    const { f, put } = await setup()
    f.settings.visionModel = 'm'
    f.settings.digestLang = 'ko'
    await put({ visionTimeoutSec: 45 })
    expect(f.settings).toEqual({ visionModel: 'm', digestLang: 'ko', visionTimeoutSec: '45' })
  })

  test('every write goes through one setMany call, never a set', async () => {
    const { f, put } = await setup()
    const calls: string[] = []
    const repo = f.repos.settingsRepo
    const { set, setMany, remove } = repo
    repo.set = async (...a) => { calls.push('set'); return set(...a) }
    repo.remove = async (...a) => { calls.push('remove'); return remove(...a) }
    repo.setMany = async (...a) => { calls.push('setMany'); return setMany(...a) }
    f.settings.visionModel = 'old'
    await put({ visionBaseUrl: 'http://h', visionModel: '', digestLang: 'ko', visionTimeoutSec: 30, barTickers: ['AAA'] })
    expect(calls).toEqual(['setMany'])
    expect(f.settings).toEqual({ visionBaseUrl: 'http://h', digestLang: 'ko', visionTimeoutSec: '30', barTickers: 'AAA' })
  })

  test('a failed write answers an error and leaves the settings as they were', async () => {
    const { f, put, saved } = await setup()
    f.settings.visionModel = 'old'
    f.repos.settingsRepo.setMany = async () => { throw new Error('write failed') }
    const res = await put({ visionModel: 'new' })
    expect(res.status).toBe(500)
    expect(f.settings).toEqual({ visionModel: 'old' })
    expect(saved).toEqual([])
  })

  test('a refused request writes nothing and does not call settingsSaved', async () => {
    const { f, put, saved } = await setup()
    expect((await put({ visionModel: 'm', digestLang: 'fr' })).status).toBe(400)
    expect((await put({ visionModel: 'm', visionTimeoutSec: 1 })).status).toBe(400)
    expect(f.settings).toEqual({})
    expect(saved).toEqual([])
  })

  test('settingsSaved is called once after a saved PUT', async () => {
    const { put, saved } = await setup()
    await put({ visionModel: 'm' })
    expect(saved).toEqual([1])
  })
})

describe('GET /api/settings: stored overrides and what is in effect', () => {
  test('source settings: the stored value is in effect', async () => {
    const { f, get } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'env-model' } })
    f.settings.visionBaseUrl = 'http://db/v1/'
    f.settings.visionModel = 'db-model'
    f.settings.visionApiKey = 'sk-secret'
    f.settings.digestLang = 'ko'
    const g = await get()
    expect(g).toMatchObject({ visionBaseUrl: 'http://db/v1', visionModel: 'db-model', digestLang: 'ko', hasVisionApiKey: true, visionTimeoutSec: 60, barTickers: [], defaultCostPpm: 700 })
    expect(g.inEffect).toEqual({
      visionBaseUrl: { value: 'http://db/v1', source: 'settings' },
      visionModel: { value: 'db-model', source: 'settings' },
      visionApiKey: { source: 'settings' },
      digestLang: { value: 'ko', source: 'settings' },
    })
    expect(JSON.stringify(g)).not.toContain('sk-secret')
  })

  test('source env: no stored override, the environment is in effect', async () => {
    const { get } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'env-model', visionApiKey: 'env-key' } })
    const g = await get()
    expect(g).toMatchObject({ visionBaseUrl: '', visionModel: '', digestLang: '', hasVisionApiKey: false })
    expect(g.inEffect).toEqual({
      visionBaseUrl: { value: 'http://env/v1', source: 'env' },
      visionModel: { value: 'env-model', source: 'env' },
      visionApiKey: { source: 'env' },
      digestLang: { value: 'en', source: 'env' },
    })
    expect(JSON.stringify(g)).not.toContain('env-key')
  })

  test('source none: nothing stored and nothing in the environment', async () => {
    const { get } = await setup()
    expect((await get()).inEffect).toEqual({
      visionBaseUrl: { value: null, source: 'none' },
      visionModel: { value: null, source: 'none' },
      visionApiKey: { source: 'none' },
      digestLang: { value: 'en', source: 'env' },
    })
  })

  test('clearing a field on the page brings the environment value back (#149)', async () => {
    const { f, put, get } = await setup({ env: { visionBaseUrl: 'http://env/v1', visionModel: 'env-model' } })
    await put({ visionBaseUrl: 'http://db/v1', visionModel: 'db-model' })
    expect((await get()).inEffect.visionModel).toEqual({ value: 'db-model', source: 'settings' })
    await put({ visionBaseUrl: '', visionModel: '' })
    expect(f.settings).toEqual({})
    const g = await get()
    expect(g).toMatchObject({ visionBaseUrl: '', visionModel: '' })
    expect(g.inEffect.visionBaseUrl).toEqual({ value: 'http://env/v1', source: 'env' })
    expect(g.inEffect.visionModel).toEqual({ value: 'env-model', source: 'env' })
  })

  test('a database failure answers 500, not stale data', async () => {
    const { f, app, auth, get } = await setup({ env: { visionModel: 'env-model' } })
    await get()
    f.repos.settingsRepo.getAll = async () => { throw new Error('db down') }
    const keep = console.error
    console.error = () => {}
    try {
      const res = await app.request('/api/settings', { headers: auth })
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'internal' })
    } finally { console.error = keep }
  })
})
