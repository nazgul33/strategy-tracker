import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs, createRun } from './http-fakes'

describe('http runs', () => {
  describe('cut-loss', () => {
    const base = { name: 'c', ticker: 'A', costPpm: 0, poolCents: 100 }

    test('POST /mr/runs stores a one-decimal percent in ppm within 0..500_000 (0 when absent or null), which GET /mr/runs/:id and GET /mr/runs return', async () => {
      const f = makeFakes()
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      const get = async (path: string) => (await app.request(path, { headers: auth })).json()
      for (const [sent, stored] of [[undefined, 0], [null, 0], [35_000, 35_000], [0, 0], [500_000, 500_000]] as const) {
        const id = await createRun(app, auth, { ...base, name: `c-${String(sent)}`, cutLossPpm: sent })
        expect([sent, f.runs.find((x) => x.id === id)!.cutLossPpm]).toEqual([sent, stored])
        expect([sent, (await get(`/api/mr/runs/${id}`)).cutLossPpm]).toEqual([sent, stored])
        expect([sent, (await get('/api/mr/runs')).find((x: any) => x.id === id).cutLossPpm]).toEqual([sent, stored])
      }
    })

    test('POST /mr/runs rejects a cutLossPpm that is not such a percent', async () => {
      const f = makeFakes()
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      for (const v of [35_001, -1_000, 1.5, '35000']) {
        const res = await app.request('/api/mr/runs', { method: 'POST', body: JSON.stringify({ ...base, cutLossPpm: v }), headers: { ...json, ...auth } })
        expect([v, res.status, (await res.json()).error]).toEqual([v, 400, 'invalid cutLossPpm'])
      }
      expect(f.runs.length).toBe(0)
    })

    test('POST /mr/runs/:id/gaps writes cutLossPpm when present, in a paused run too, and leaves it untouched when absent', async () => {
      const f = makeFakes()
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      const id = await createRun(app, auth, base)
      const gaps = (body: unknown) => app.request(`/api/mr/runs/${id}/gaps`, { method: 'POST', body: JSON.stringify(body), headers: { ...json, ...auth } })
      const stored = () => { const r = f.runs.find((x) => x.id === id)!; return [r.buyGapPpm, r.sellGapPpm, r.cutLossPpm] }
      expect((await gaps({ buyGapPpm: 100, sellGapPpm: 200, cutLossPpm: 35_000 })).status).toBe(204)
      expect(stored()).toEqual([100, 200, 35_000])
      expect((await gaps({ buyGapPpm: 100, sellGapPpm: 200 })).status).toBe(204)
      expect(stored()).toEqual([100, 200, 35_000])
      // an explicit 0 turns it off, rather than being treated as absent
      expect((await gaps({ buyGapPpm: 100, sellGapPpm: 200, cutLossPpm: 0 })).status).toBe(204)
      expect(stored()).toEqual([100, 200, 0])
      await app.request(`/api/mr/runs/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'paused' }), headers: { ...json, ...auth } })
      expect((await gaps({ buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 20_000 })).status).toBe(204)
      expect(stored()).toEqual([0, 0, 20_000])
    })

    test('POST /mr/runs/:id/gaps rejects a bad or null cutLossPpm and changes nothing', async () => {
      const f = makeFakes()
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      const id = await createRun(app, auth, { ...base, buyGapPpm: 10, sellGapPpm: 20, cutLossPpm: 35_000 })
      for (const v of [35_001, null]) {
        const res = await app.request(`/api/mr/runs/${id}/gaps`, { method: 'POST', body: JSON.stringify({ buyGapPpm: 100, sellGapPpm: 200, cutLossPpm: v }), headers: { ...json, ...auth } })
        expect([v, res.status]).toEqual([v, 400])
        expect((await res.json()).error).toBe('invalid cutLossPpm')
        const run = f.runs.find((x) => x.id === id)!
        expect([run.buyGapPpm, run.sellGapPpm, run.cutLossPpm]).toEqual([10, 20, 35_000])
      }
    })
  })

  describe('costPpm default', () => {
    const base = { name: 'c', ticker: 'A', poolCents: 100 }
    const setup = (defaultCostPpm: number) => {
      const f = makeFakes()
      const deps = makeDeps(f)
      deps.defaultSettings.defaultCostPpm = defaultCostPpm
      return { f, app: createApp(deps) }
    }

    test('POST /mr/runs stores the sent costPpm, 0 included, and the env default when absent', async () => {
      const { f, app } = setup(1250)
      const auth = await loginAs(app)
      for (const [sent, stored] of [[undefined, 1250], [0, 0], [200, 200]] as const) {
        const id = await createRun(app, auth, { ...base, name: `c-${String(sent)}`, costPpm: sent })
        expect([sent, f.runs.find((x) => x.id === id)!.costPpm]).toEqual([sent, stored])
      }
    })

    test('POST /mr/runs rejects costPpm 5 or null', async () => {
      const { f, app } = setup(1250)
      const auth = await loginAs(app)
      for (const costPpm of [5, null]) {
        const res = await app.request('/api/mr/runs', { method: 'POST', body: JSON.stringify({ ...base, costPpm }), headers: { ...json, ...auth } })
        expect([costPpm, res.status, (await res.json()).error]).toEqual([costPpm, 400, 'invalid costPpm'])
      }
      expect(f.runs.length).toBe(0)
    })
  })
})
