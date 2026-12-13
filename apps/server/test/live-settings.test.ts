import { describe, expect, test } from 'bun:test'
import { makeLiveSettings } from '../src/wire/live-settings'
import type { SettingsRepo } from '../src/db/repos-settings'

function fakeRepo(rows: Record<string, string> = {}) {
  const repo: SettingsRepo & { rows: Record<string, string>; reads: number } = {
    rows,
    reads: 0,
    async getAll() { repo.reads++; return { ...repo.rows } },
    async set(k, v) { repo.rows[k] = v },
    async remove(k) { delete repo.rows[k] },
    async setMany(sets, removes = []) { for (const [k, v] of Object.entries(sets)) repo.rows[k] = v; for (const k of removes) delete repo.rows[k] },
  }
  return repo
}

const ENV = { visionBaseUrl: 'http://env/v1', visionModel: 'env-model', visionApiKey: 'env-key', digestLang: 'en' as const }
const NO_ENV = { digestLang: 'en' as const }

describe('LiveSettings resolution (R1): a stored value that is not empty after trim wins, else env, else none', () => {
  test('stored wins over env, per field', async () => {
    const live = makeLiveSettings({ settingsRepo: fakeRepo({ visionBaseUrl: 'http://db/v1', visionModel: 'db-model', visionApiKey: 'db-key' }), env: ENV })
    expect(await live.vision()).toMatchObject({
      baseUrl: 'http://db/v1', baseUrlSource: 'settings', model: 'db-model', modelSource: 'settings', apiKey: 'db-key', apiKeySource: 'settings', timeoutMs: 60_000,
    })
  })

  test("a stored '' or whitespace falls back to env", async () => {
    for (const blank of ['', '   ', '\t\n']) {
      const live = makeLiveSettings({ settingsRepo: fakeRepo({ visionBaseUrl: blank, visionModel: blank, visionApiKey: blank }), env: ENV })
      expect(await live.vision()).toMatchObject({
        baseUrl: 'http://env/v1', baseUrlSource: 'env', model: 'env-model', modelSource: 'env', apiKey: 'env-key', apiKeySource: 'env',
      })
    }
  })

  test('no row at all falls back to env', async () => {
    const live = makeLiveSettings({ settingsRepo: fakeRepo(), env: ENV })
    expect(await live.vision()).toMatchObject({ baseUrl: 'http://env/v1', baseUrlSource: 'env', model: 'env-model', modelSource: 'env', apiKey: 'env-key', apiKeySource: 'env' })
  })

  test('nothing stored and nothing in env is null with source none', async () => {
    for (const env of [NO_ENV, { ...NO_ENV, visionBaseUrl: '  ', visionModel: '', visionApiKey: ' ' }]) {
      const live = makeLiveSettings({ settingsRepo: fakeRepo({ visionBaseUrl: ' ' }), env })
      expect(await live.vision()).toEqual({ baseUrl: null, baseUrlSource: 'none', model: null, modelSource: 'none', apiKey: null, apiKeySource: 'none', timeoutMs: 60_000 })
    }
  })

  test('values are trimmed and the URL loses its trailing slashes, stored or env', async () => {
    const stored = makeLiveSettings({ settingsRepo: fakeRepo({ visionBaseUrl: '  http://db/v1/  ', visionModel: ' m ', visionApiKey: ' k ' }), env: ENV })
    expect(await stored.vision()).toMatchObject({ baseUrl: 'http://db/v1', model: 'm', apiKey: 'k' })
    const env = makeLiveSettings({ settingsRepo: fakeRepo(), env: { ...ENV, visionBaseUrl: 'http://env/v1//' } })
    expect(await env.vision()).toMatchObject({ baseUrl: 'http://env/v1' })
  })

  test('the time limit is the stored usable value, else 60 s', async () => {
    expect((await makeLiveSettings({ settingsRepo: fakeRepo({ visionTimeoutSec: '90' }), env: ENV }).vision()).timeoutMs).toBe(90_000)
    expect((await makeLiveSettings({ settingsRepo: fakeRepo({ visionTimeoutSec: '3' }), env: ENV }).vision()).timeoutMs).toBe(60_000)
  })

  test('language: a stored en or ko wins, anything else is the env language', async () => {
    const lang = async (stored: string | undefined, env: 'en' | 'ko') => {
      const live = makeLiveSettings({ settingsRepo: fakeRepo(stored === undefined ? {} : { digestLang: stored }), env: { digestLang: env } })
      await live.refresh()
      return live.lang()
    }
    expect(await lang('ko', 'en')).toBe('ko')
    expect(await lang('en', 'ko')).toBe('en')
    expect(await lang(' ko ', 'en')).toBe('ko')
    expect(await lang('', 'ko')).toBe('ko')
    expect(await lang('fr', 'ko')).toBe('ko')
    expect(await lang(undefined, 'ko')).toBe('ko')
    expect(await lang(undefined, 'en')).toBe('en')
  })
})

describe('LiveSettings cache', () => {
  test('lang() is the env language before the first refresh, then the stored one after it', async () => {
    const repo = fakeRepo({ digestLang: 'ko' })
    const live = makeLiveSettings({ settingsRepo: repo, env: { digestLang: 'en' } })
    expect(live.lang()).toBe('en')
    await live.refresh()
    expect(live.lang()).toBe('ko')
    expect(repo.reads).toBe(1)
  })

  test('lang() reads the cache and never the table', async () => {
    const repo = fakeRepo({ digestLang: 'ko' })
    const live = makeLiveSettings({ settingsRepo: repo, env: { digestLang: 'en' } })
    await live.refresh()
    repo.rows.digestLang = 'en'
    expect(live.lang()).toBe('ko')
    expect(repo.reads).toBe(1)
  })

  test('vision() reads the table once and refreshes the cache (R2)', async () => {
    const repo = fakeRepo({ digestLang: 'ko' })
    const live = makeLiveSettings({ settingsRepo: repo, env: { digestLang: 'en' } })
    await live.vision()
    expect(repo.reads).toBe(1)
    expect(live.lang()).toBe('ko')
    repo.rows.visionModel = 'hand-edited'
    expect((await live.vision()).model).toBe('hand-edited')
    expect(repo.reads).toBe(2)
  })

  test('a read that started earlier but finishes later never replaces a newer one', async () => {
    const repo = fakeRepo()
    const gates: ((rows: Record<string, string>) => void)[] = []
    repo.getAll = () => new Promise((done) => { gates.push(done) })
    const live = makeLiveSettings({ settingsRepo: repo, env: { digestLang: 'en' } })
    const older = live.refresh()
    const newer = live.refresh()
    gates[1]!({ digestLang: 'ko' })
    await newer
    expect(live.lang()).toBe('ko')
    gates[0]!({ digestLang: 'en', visionModel: 'stale' })
    await older
    expect(live.lang()).toBe('ko')
    expect(live.snapshot().visionModel).toBe('')
  })

  test('vision() rejects when the table cannot be read, and keeps the cache', async () => {
    const repo = fakeRepo({ digestLang: 'ko' })
    const live = makeLiveSettings({ settingsRepo: repo, env: { digestLang: 'en' } })
    await live.refresh()
    repo.getAll = async () => { throw new Error('db down') }
    await expect(live.vision()).rejects.toThrow('db down')
    expect(live.lang()).toBe('ko')
  })

  test('refresh never throws; the last good cache stays', async () => {
    const repo = fakeRepo({ digestLang: 'ko' })
    const live = makeLiveSettings({ settingsRepo: repo, env: { digestLang: 'en' } })
    await live.refresh()
    repo.getAll = async () => { throw new Error('db down') }
    const errors: unknown[][] = []
    const keep = console.error
    console.error = (...a: unknown[]) => { errors.push(a) }
    try { await live.refresh() } finally { console.error = keep }
    expect(errors).toHaveLength(1)
    expect(live.lang()).toBe('ko')
  })
})

describe('LiveSettings.snapshot', () => {
  test('stored overrides, in-effect values and sources; the key never', async () => {
    const live = makeLiveSettings({
      settingsRepo: fakeRepo({ visionBaseUrl: 'http://db/v1/', visionApiKey: 'sk-secret', digestLang: 'ko', visionTimeoutSec: '90', barTickers: 'AAA,BBB' }),
      env: ENV,
    })
    await live.refresh()
    const view = live.snapshot()
    expect(view).toEqual({
      visionBaseUrl: 'http://db/v1', visionModel: '', digestLang: 'ko', hasVisionApiKey: true, visionTimeoutSec: 90, barTickers: ['AAA', 'BBB'],
      inEffect: {
        visionBaseUrl: { value: 'http://db/v1', source: 'settings' },
        visionModel: { value: 'env-model', source: 'env' },
        visionApiKey: { source: 'settings' },
        digestLang: { value: 'ko', source: 'settings' },
      },
    })
    expect(JSON.stringify(view)).not.toContain('sk-secret')
    expect(JSON.stringify(view)).not.toContain('env-key')
  })

  test('env and none sources; a blank stored value is no override', async () => {
    const live = makeLiveSettings({ settingsRepo: fakeRepo({ visionBaseUrl: '  ', visionModel: '', visionApiKey: ' ', digestLang: 'fr' }), env: { digestLang: 'ko', visionModel: 'm' } })
    await live.refresh()
    expect(live.snapshot()).toEqual({
      visionBaseUrl: '', visionModel: '', digestLang: '', hasVisionApiKey: false, visionTimeoutSec: 60, barTickers: [],
      inEffect: {
        visionBaseUrl: { value: null, source: 'none' },
        visionModel: { value: 'm', source: 'env' },
        visionApiKey: { source: 'none' },
        digestLang: { value: 'ko', source: 'env' },
      },
    })
  })

  test('the key source is env when only the environment has one', async () => {
    const live = makeLiveSettings({ settingsRepo: fakeRepo(), env: ENV })
    await live.refresh()
    expect(live.snapshot().inEffect.visionApiKey).toEqual({ source: 'env' })
    expect(live.snapshot().hasVisionApiKey).toBe(false)
  })
})
