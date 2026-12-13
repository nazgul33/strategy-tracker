import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs } from './http-fakes'
import { FAKE_TX } from './vision-records-fakes'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const call = (o: Record<string, unknown> = {}) => f.records.visionCallRepo.insert({
    source: 'telegram', purpose: 'read', strategy: 'mr', runId: 1, model: 'm-1', promptVersion: 'aaaaaaaaaaaa', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + Math.random(), ...o,
  } as never)
  const read = async (visionCallId: number, captureId: number | null = 1) => (await f.records.captureReadRepo.insertMany(FAKE_TX, [{
    visionCallId, captureId, position: 0, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: 5, filledOn: '2026-11-10', orderType: null, orderPrice: null, orderPriceRead: false,
    orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null,
  }]))[0]!
  const get = (q: string) => app.request(`/api/vision-reviews/summary${q}`, { headers: auth })
  return { f, app, auth, call, read, get }
}

describe('GET /api/vision-reviews/summary', () => {
  test('needs the session', async () => {
    const { app } = await setup()
    expect((await app.request('/api/vision-reviews/summary?strategy=mr')).status).toBe(401)
  })

  test('needs a strategy: mr, ib or vr', async () => {
    const { get } = await setup()
    for (const q of ['', '?strategy=', '?strategy=xx']) {
      const res = await get(q)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-strategy' })
    }
  })

  test('refuses a bound that is not a moment, or a range that ends before it starts', async () => {
    const { get } = await setup()
    for (const q of ['&from=yesterday', '&to=2026-13-45', '&from=2026-12-10T00:00:00Z&to=2026-12-01T00:00:00Z']) {
      const res = await get(`?strategy=mr${q}`)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-range' })
    }
  })

  test('answers the strategy\'s figures; from and to are ISO instants or plain UTC stamps', async () => {
    const { f, call, read, get } = await setup()
    await call({ outcome: 'http', fills: 0 })
    const ok = await call({ fills: 2 })
    await read(ok)
    await call({ strategy: 'ib', fills: 4 })
    f.records.calls[0]!.calledAt = '2026-12-01 10:00:00'
    f.records.calls[1]!.calledAt = '2026-12-10 10:00:00'
    f.records.calls[2]!.calledAt = '2026-12-10 10:00:00'
    const all = await (await get('?strategy=mr')).json()
    expect(all).toMatchObject({ calls: 2, fills: 2, rows: 1, failed: { http: 1 }, byVersion: [], mask: { calls: 0, failed: 0 } })
    const iso = await (await get('?strategy=mr&from=2026-12-05T00:00:00.000Z')).json()
    expect(iso.calls).toBe(1)
    const plain = await (await get('?strategy=mr&from=2026-12-05 00:00:00&to=2026-12-31 00:00:00')).json()
    expect(plain.calls).toBe(1)
    expect((await (await get('?strategy=ib')).json()).fills).toBe(4)
  })

  test('days=7|30|90|all lets the server count back from now; from and to still work for a custom range', async () => {
    const { f, call, get } = await setup()
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
    for (const at of [ago(2), ago(20), ago(60), ago(200)]) {
      await call()
      f.records.calls.at(-1)!.calledAt = at
    }
    const calls = async (q: string) => (await (await get(`?strategy=mr${q}`)).json()).calls
    expect(await calls('&days=7')).toBe(1)
    expect(await calls('&days=30')).toBe(2)
    expect(await calls('&days=90')).toBe(3)
    expect(await calls('&days=all')).toBe(4)
    expect(await calls('')).toBe(4)
    expect(await calls(`&from=${encodeURIComponent(ago(70) + '')}`)).toBe(3)
  })

  test('days is one of 7, 30, 90 or all, and cannot come with from or to', async () => {
    const { get } = await setup()
    for (const q of ['&days=1', '&days=', '&days=seven', '&days=7&from=2026-12-01 00:00:00', '&days=30&to=2026-12-01 00:00:00']) {
      const res = await get(`?strategy=mr${q}`)
      expect({ q, status: res.status }).toEqual({ q, status: 400 })
      expect(await res.json()).toEqual({ error: 'invalid-range' })
    }
  })

  test('deleting a card leaves the summary unchanged', async () => {
    const { f, app, auth, call, read, get } = await setup()
    const c = await call({ fills: 1 })
    const readId = await read(c, 7)
    await f.records.visionDecisionRepo.insert(FAKE_TX, { readId, captureId: 7, runId: 1, outcome: 'confirmed', final: { side: 'buy', shares: 2, price: 100000n, filledOn: '2026-11-10', fee: 5 }, feeOverridden: false })
    await f.repos.captureImageRepo.insertIgnore({ captureId: 7, mime: 'image/png', bytes: PNG, byteLen: PNG.length })
    await f.repos.captureImageRepo.setKeep(7)
    const before = await (await get('?strategy=mr')).json()
    expect(before).toMatchObject({ bookedEdited: 1, editedBy: { shares: 1 } })
    expect((await app.request('/api/vision-reviews/7', { method: 'DELETE', headers: auth })).status).toBe(200)
    expect(f.captureImages.some((x) => x.captureId === 7)).toBe(false)
    expect(await (await get('?strategy=mr')).json()).toEqual(before)
    void json
  })
})
