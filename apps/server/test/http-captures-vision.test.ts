import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeCaptureRouting } from '../src/wire/capture-route'
import { makeLiveSettings } from '../src/wire/live-settings'
import { form, png, post } from './http-captures-fixture'
import { loginAs, makeDeps, makeFakes } from './http-fakes'
import { visionFetch } from './wire-capture-fakes'

// The real routing over the live settings and the real settings route: the 503 follows what is saved, with no restart.
async function setup(env: { visionBaseUrl?: string; visionModel?: string } = {}) {
  const f = makeFakes()
  await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'NVDA', name: 'M', poolCents: 1_000_000, costPpm: 30 })
  const live = makeLiveSettings({ settingsRepo: f.repos.settingsRepo, env: { ...env, digestLang: 'en' } })
  const urls: string[] = []
  const fetchImpl = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => { urls.push(String(url)); return visionFetch(url, init) }) as unknown as typeof fetch
  const app = createApp({
    ...makeDeps(f),
    live,
    settingsSaved: live.refresh,
    routeCapture: makeCaptureRouting({ maskScreenshots: false, repos: f.repos, getVision: live.vision, today: () => '2026-11-10', fetchImpl }),
  })
  const auth = await loginAs(app)
  const upload = () => post(app, auth, form([['image', png()], ['strategy', 'mr']]))
  const save = (body: Record<string, unknown>) => app.request('/api/settings', { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { upload, save, urls, f }
}

describe('POST /api/captures follows the saved vision settings', () => {
  test('503 while nothing supplies the URL or the model, and the next upload works right after a save', async () => {
    const s = await setup()
    const refused = await s.upload()
    expect(refused.status).toBe(503)
    expect(await refused.json()).toEqual({ error: 'vision-not-configured' })
    expect((await s.save({ visionBaseUrl: 'http://lm/v1' })).status).toBe(200)
    expect((await s.upload()).status).toBe(503)
    expect((await s.save({ visionModel: 'm' })).status).toBe(200)
    const ok = await s.upload()
    expect(ok.status).toBe(200)
    expect((await ok.json()).events[0]).toMatchObject({ type: 'outcome', runId: 1 })
    expect(s.urls).toEqual(['http://lm/v1/chat/completions'])
  })

  test('a changed URL is used by the next upload, and clearing it falls back to the environment', async () => {
    const s = await setup({ visionBaseUrl: 'http://env/v1', visionModel: 'm' })
    await s.save({ visionBaseUrl: 'http://saved/v1' })
    await s.upload()
    await s.save({ visionBaseUrl: '' })
    await s.upload()
    expect(s.urls).toEqual(['http://saved/v1/chat/completions', 'http://env/v1/chat/completions'])
  })

  test('clearing a saved model with no environment value refuses the next upload', async () => {
    const s = await setup({ visionBaseUrl: 'http://env/v1' })
    await s.save({ visionModel: 'm' })
    expect((await s.upload()).status).toBe(200)
    await s.save({ visionModel: '' })
    expect((await s.upload()).status).toBe(503)
  })
})
