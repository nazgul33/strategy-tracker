import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, PASSWORD, json, loginAs } from './http-fakes'

describe('http settings', () => {
  test('get masks key, put validates digestLang, reflects db', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const lr = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: { 'content-type': 'application/json' } })
    const token = (await lr.json()).token
    const auth = { Authorization: `Bearer ${token}` }
    await f.repos.settingsRepo.set('visionApiKey', 'sk-123')
    const g = await app.request('/api/settings', { headers: auth })
    const gb = await g.json()
    expect(gb.hasVisionApiKey).toBe(true)
    expect(JSON.stringify(gb)).not.toContain('sk-123')
    // invalid digestLang
    const bad = await app.request('/api/settings', { method: 'PUT', body: JSON.stringify({ digestLang: 'fr' }), headers: { 'content-type': 'application/json', ...auth } })
    expect(bad.status).toBe(400)
    // put then get
    const put = await app.request('/api/settings', { method: 'PUT', body: JSON.stringify({ visionModel: 'newmodel', digestLang: 'ko' }), headers: { 'content-type': 'application/json', ...auth } })
    expect(put.status).toBe(200)
    const g2 = await app.request('/api/settings', { headers: auth })
    const gb2 = await g2.json()
    expect(gb2.visionModel).toBe('newmodel')
    expect(gb2.digestLang).toBe('ko')
  })

  test('GET exposes the env-owned defaultCostPpm; PUT cannot change it', async () => {
    const f = makeFakes()
    const deps = makeDeps(f)
    deps.defaultSettings.defaultCostPpm = 1250
    const app = createApp(deps)
    const auth = await loginAs(app)
    expect((await (await app.request('/api/settings', { headers: auth })).json()).defaultCostPpm).toBe(1250)
    const put = await app.request('/api/settings', { method: 'PUT', body: JSON.stringify({ defaultCostPpm: 50, digestLang: 'ko' }), headers: { ...json, ...auth } })
    expect(put.status).toBe(200)
    expect(Object.keys(f.settings)).not.toContain('defaultCostPpm')
    const after = await (await app.request('/api/settings', { headers: auth })).json()
    expect(after.defaultCostPpm).toBe(1250)
    expect(after.digestLang).toBe('ko')
  })

  describe('visionTimeoutSec', () => {
    const put = (app: ReturnType<typeof createApp>, auth: Record<string, string>, body: unknown) =>
      app.request('/api/settings', { method: 'PUT', body: JSON.stringify(body), headers: { ...json, ...auth } })

    test('GET returns visionTimeoutSec 60 by default, the stored value when usable, 60 when the stored value is not', async () => {
      const f = makeFakes()
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      const get = async () => (await (await app.request('/api/settings', { headers: auth })).json()).visionTimeoutSec
      expect(await get()).toBe(60)
      await f.repos.settingsRepo.set('visionTimeoutSec', '90')
      expect(await get()).toBe(90)
      for (const bad of ['3', '9999', 'abc', '', '12.5']) {
        await f.repos.settingsRepo.set('visionTimeoutSec', bad)
        expect(await get()).toBe(60)
      }
    })

    test('PUT stores a usable visionTimeoutSec given as a number or as digits', async () => {
      const f = makeFakes()
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      expect((await put(app, auth, { visionTimeoutSec: 120 })).status).toBe(200)
      expect(f.settings.visionTimeoutSec).toBe('120')
      expect((await put(app, auth, { visionTimeoutSec: '45' })).status).toBe(200)
      expect(f.settings.visionTimeoutSec).toBe('45')
      expect((await (await app.request('/api/settings', { headers: auth })).json()).visionTimeoutSec).toBe(45)
    })

    test('PUT answers 400 invalid visionTimeoutSec for 4, 241, 12.5, "abc" and "", and saves nothing from that request', async () => {
      const f = makeFakes()
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      for (const bad of [4, 241, 12.5, 'abc', '']) {
        const res = await put(app, auth, { visionModel: 'm-' + String(bad), visionTimeoutSec: bad })
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: 'invalid visionTimeoutSec' })
      }
      expect(f.settings).toEqual({})
    })
  })
})
