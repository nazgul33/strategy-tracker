import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import type { FinalValues, NewCaptureRead } from '../src/domain/vision-records-types'
import { makeFakes, makeDeps, PASSWORD, json, loginAs } from './http-fakes'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10])

const FAKE_TX = {} as never

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const keep = async (captureId: number, createdAt: string, mime = 'image/png') => {
    await f.repos.captureImageRepo.insertIgnore({ captureId, mime, bytes: PNG, byteLen: PNG.length })
    await f.repos.captureImageRepo.setKeep(captureId)
    f.captureImages.find((x) => x.captureId === captureId)!.createdAt = createdAt
  }
  const calls = new Map<string, number>()
  /**
   * A read of the capture by a call of the strategy (one call per strategy and capture) and, unless `decision` is null, a decision on it.
   * `read` and `final` are what was read and what was booked.
   */
  const decide = async (captureId: number, strategy: 'mr' | 'ib' | 'vr', o: {
    runId?: number; ticker?: string; read?: Partial<NewCaptureRead>; decision?: { outcome: 'confirmed' | 'rejected'; final?: FinalValues | null; feeOverridden?: boolean } | null
  } = {}) => {
    const key = `${strategy}:${captureId}`
    if (!calls.has(key)) {
      calls.set(key, await f.records.visionCallRepo.insert({
        source: 'telegram', purpose: 'read', strategy, runId: o.runId ?? 1, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + key,
      }))
    }
    const [readId] = await f.records.captureReadRepo.insertMany(FAKE_TX, [{
      visionCallId: calls.get(key)!, captureId, position: 0, side: 'buy', ticker: o.ticker ?? 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10', orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null, ...o.read,
    }]) as [number]
    const d = o.decision === undefined ? { outcome: 'confirmed' as const, final: { side: 'buy' as const, shares: 2, price: 100000n, filledOn: '2026-11-10', fee: 7 } } : o.decision
    if (d !== null) {
      await f.records.visionDecisionRepo.insert(FAKE_TX, { readId, captureId, runId: o.runId ?? 1, outcome: d.outcome, final: d.final === undefined ? null : d.final, feeOverridden: d.feeOverridden ?? false })
    }
    return readId
  }
  const get = async (path: string) => (await app.request(path, { headers: auth })).json()
  return { f, app, auth, keep, decide, get }
}

describe('http vision reviews', () => {
  test('GET /api/vision-reviews needs a strategy: mr, ib or vr', async () => {
    const { app, auth } = await setup()
    for (const q of ['', '?strategy=', '?strategy=xx', '?strategy=MR']) {
      const res = await app.request(`/api/vision-reviews${q}`, { headers: auth })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-strategy' })
    }
    for (const s of ['mr', 'ib', 'vr']) expect((await app.request(`/api/vision-reviews?strategy=${s}`, { headers: auth })).status).toBe(200)
  })

  test('GET is empty when nothing is kept', async () => {
    const { f, app, auth, decide } = await setup()
    await f.repos.captureImageRepo.insertIgnore({ captureId: 1, mime: 'image/png', bytes: PNG, byteLen: PNG.length })
    await decide(1, 'mr')
    const res = await app.request('/api/vision-reviews?strategy=mr', { headers: auth })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ entries: [] })
  })

  test('GET groups the decided reads under their capture, newest capture first, a rejected fill with no final', async () => {
    const { app, auth, keep, decide } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await keep(2, '2026-11-12 09:00:00', 'image/jpeg')
    await decide(1, 'mr')
    await decide(2, 'mr', { ticker: 'MSFT', runId: 2 })
    await decide(1, 'mr', { decision: { outcome: 'rejected' } })
    const { entries } = await (await app.request('/api/vision-reviews?strategy=mr', { headers: auth })).json()
    expect(entries.map((e: any) => e.captureId)).toEqual([2, 1])
    expect(entries[0]).toMatchObject({ captureId: 2, runId: 2, ticker: 'MSFT', mime: 'image/jpeg', byteLen: PNG.length, createdAt: '2026-11-12 09:00:00' })
    expect(entries[0].fills).toHaveLength(1)
    const fills = entries[1].fills
    expect(fills.map((x: any) => x.outcome)).toEqual(['confirmed', 'rejected'])
    expect(fills[0]).toEqual({
      id: expect.any(Number), outcome: 'confirmed', edited: true, feeOverridden: false,
      detected: { side: 'buy', shares: 3, price: '100000', filledOn: '2026-11-10', fee: null },
      final: { side: 'buy', shares: 2, price: '100000', filledOn: '2026-11-10', fee: 7 },
    })
    expect(fills[1].final).toBeNull()
    expect(fills[1].edited).toBe(false)
  })

  test('edited follows the one rule: the fee counts only when read or set; an undated read keeps the day the intake gave it', async () => {
    const { app, auth, keep, decide } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    const same = { side: 'buy' as const, shares: 3, price: 100000n, filledOn: '2026-11-10', fee: 7 }
    await decide(1, 'mr', { decision: { outcome: 'confirmed', final: same } })
    await decide(1, 'mr', { decision: { outcome: 'confirmed', final: same, feeOverridden: true } })
    await decide(1, 'mr', { read: { filledOn: null }, decision: { outcome: 'confirmed', final: { ...same, filledOn: '2026-11-12' } } })
    await decide(1, 'mr', { read: { fee: 7 }, decision: { outcome: 'confirmed', final: same } })
    const { entries } = await (await app.request('/api/vision-reviews?strategy=mr', { headers: auth })).json()
    expect(entries[0].fills.map((x: any) => x.edited)).toEqual([false, true, false, false])
  })

  test('an entry carries the model and prompt version of the call that read it, whether bands were applied and whether it is a marked sample', async () => {
    const { f, keep, decide, get } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await keep(2, '2026-11-11 09:00:00')
    await decide(1, 'mr')
    await decide(2, 'mr')
    f.records.calls[1]!.model = 'm-2'
    f.records.calls[1]!.promptVersion = 'fedcba987654'
    f.captureImages.find((x) => x.captureId === 2)!.masked = true
    f.sampleMarked.add(2)
    const { entries } = await get('/api/vision-reviews?strategy=mr')
    expect(entries.map((e: any) => [e.captureId, e.model, e.promptVersion, e.masked, e.sampleMarked])).toEqual([
      [2, 'm-2', 'fedcba987654', true, true],
      [1, 'm', 'abcdef012345', false, false],
    ])
  })

  test('a read decided twice shows its latest decision only', async () => {
    const { f, app, auth, keep, decide } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    const readId = await decide(1, 'mr', { decision: { outcome: 'rejected' } })
    await f.records.visionDecisionRepo.insert(FAKE_TX, { readId, captureId: 1, runId: 1, outcome: 'confirmed', final: { side: 'buy', shares: 3, price: 100000n, filledOn: '2026-11-10', fee: 0 }, feeOverridden: false })
    const { entries } = await (await app.request('/api/vision-reviews?strategy=mr', { headers: auth })).json()
    expect(entries[0].fills.map((x: any) => x.outcome)).toEqual(['confirmed'])
  })

  test('a kept capture with reads but no decision is not listed', async () => {
    const { app, auth, keep, decide } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await decide(1, 'mr', { decision: null })
    expect(await (await app.request('/api/vision-reviews?strategy=mr', { headers: auth })).json()).toEqual({ entries: [] })
  })

  test('GET ?strategy=ib returns IB\'s kept captures only, and ?strategy=mr and ?strategy=vr leave them out', async () => {
    const { get, keep, decide } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await keep(2, '2026-12-03 09:00:00')
    await keep(3, '2026-12-04 09:00:00')
    await decide(1, 'mr')
    await decide(2, 'ib', { ticker: 'TQQQ', runId: 200_001 })
    await decide(3, 'vr', { ticker: 'SOXL', runId: 300_001 })
    expect((await get('/api/vision-reviews?strategy=ib')).entries.map((e: any) => [e.captureId, e.ticker, e.runId])).toEqual([[2, 'TQQQ', 200_001]])
    expect((await get('/api/vision-reviews?strategy=mr')).entries.map((e: any) => e.captureId)).toEqual([1])
    expect((await get('/api/vision-reviews?strategy=vr')).entries.map((e: any) => e.captureId)).toEqual([3])
  })

  test('GET lists entries newest first, same-time ties by capture id', async () => {
    const { keep, decide, get } = await setup()
    for (const [id, at] of [[1, '2026-11-10 09:00:00'], [2, '2026-11-12 09:00:00'], [3, '2026-11-12 09:00:00'], [4, '2026-11-11 09:00:00']] as const) {
      await keep(id, at)
      await decide(id, 'mr')
    }
    const { entries } = await get('/api/vision-reviews?strategy=mr')
    expect(entries.map((e: any) => e.captureId)).toEqual([3, 2, 4, 1])
  })

  test('GET never carries image bytes', async () => {
    const { keep, decide, get } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await decide(1, 'mr')
    const body = await get('/api/vision-reviews?strategy=mr')
    expect(Object.keys(body.entries[0]).sort()).toEqual(['byteLen', 'captureId', 'createdAt', 'fills', 'masked', 'mime', 'model', 'promptVersion', 'runId', 'sampleMarked', 'ticker'])
  })

  test('deleting a card removes the image only: the reads and the decisions stay', async () => {
    const { f, app, auth, keep, decide } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await keep(2, '2026-11-11 09:00:00')
    await decide(1, 'mr')
    await decide(1, 'mr', { decision: { outcome: 'rejected' } })
    await decide(2, 'ib')
    const res = await app.request('/api/vision-reviews/1', { method: 'DELETE', headers: auth })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(f.captureImages.map((x) => x.captureId)).toEqual([2])
    expect(f.records.reads.map((r) => r.captureId)).toEqual([1, 1, 2])
    expect(f.records.decisions.map((d) => d.captureId)).toEqual([1, 1, 2])
  })

  test('DELETE works on any strategy\'s capture: the route is one for all', async () => {
    const { f, app, auth, keep, decide } = await setup()
    await keep(2, '2026-12-03 09:00:00')
    await decide(2, 'ib')
    expect((await app.request('/api/vision-reviews/2', { method: 'DELETE', headers: auth })).status).toBe(200)
    expect(f.captureImages).toEqual([])
  })

  test('DELETE answers 404 for an unknown capture and for an image that is not kept, and deletes nothing', async () => {
    const { f, app, auth, keep } = await setup()
    await keep(2, '2026-11-11 09:00:00')
    await f.repos.captureImageRepo.insertIgnore({ captureId: 3, mime: 'image/png', bytes: PNG, byteLen: PNG.length })
    for (const id of ['99', '3', '0x2', '02', 'abc']) {
      const res = await app.request(`/api/vision-reviews/${id}`, { method: 'DELETE', headers: auth })
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not-found' })
    }
    expect(f.captureImages.map((x) => x.captureId)).toEqual([2, 3])
  })

  test('DELETE answers 409 sample-marked for a capture marked as a test sample, and deletes nothing', async () => {
    const { f, app, auth, keep } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    f.sampleMarked.add(1)
    const res = await app.request('/api/vision-reviews/1', { method: 'DELETE', headers: auth })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'sample-marked' })
    expect(f.captureImages).toHaveLength(1)
  })

  test('DELETE goes through one discard call', async () => {
    const { f, app, auth, keep, decide } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await decide(1, 'mr')
    f.repos.captureImageRepo.deleteFor = async () => { throw new Error('two-step delete used') }
    expect((await app.request('/api/vision-reviews/1', { method: 'DELETE', headers: auth })).status).toBe(200)
    expect(f.captureImages).toHaveLength(0)
  })

  test('DELETE and image GET reject non-canonical capture ids', async () => {
    const { f, app, auth, keep } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    const del = await app.request('/api/vision-reviews/0x1', { method: 'DELETE', headers: auth })
    expect(del.status).toBe(404)
    expect(f.captureImages.find((x) => x.captureId === 1)?.keep).toBe(true)
    expect((await app.request('/api/captures/1e0/image', { headers: auth })).status).toBe(404)
  })

  test('the routes require credentials, and the old IB route is gone', async () => {
    const { app, auth } = await setup()
    expect((await app.request('/api/vision-reviews?strategy=mr')).status).toBe(401)
    expect((await app.request('/api/vision-reviews/1', { method: 'DELETE' })).status).toBe(401)
    expect((await app.request('/api/ib/vision-reviews', { headers: auth })).status).toBe(404)
    expect((await app.request('/api/ib/vision-reviews/1', { method: 'DELETE', headers: auth })).status).toBe(404)
  })
})

describe('http capture image', () => {
  test('GET /api/captures/:id/image returns the bytes with the stored content type', async () => {
    const { app, auth, keep } = await setup()
    await keep(5, '2026-11-10 09:00:00', 'image/jpeg')
    const res = await app.request('/api/captures/5/image', { headers: auth })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('cache-control')).toBe('private, max-age=300')
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true)
  })

  test('GET /api/captures/:id/image serves an unkept image too (the pending thumbnail)', async () => {
    const { f, app, auth } = await setup()
    await f.repos.captureImageRepo.insertIgnore({ captureId: 5, mime: 'image/png', bytes: PNG, byteLen: PNG.length })
    expect((await app.request('/api/captures/5/image', { headers: auth })).status).toBe(200)
  })

  test('GET /api/captures/:id/image 404s for an unknown capture', async () => {
    const { app, auth, keep } = await setup()
    await keep(5, '2026-11-10 09:00:00')
    for (const id of ['99', 'abc', '0', '-1', '1.5']) {
      const res = await app.request(`/api/captures/${id}/image`, { headers: auth })
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not-found' })
    }
  })

  test('GET /api/captures/:id/image without credentials 401s and leaks no bytes', async () => {
    const { app, keep } = await setup()
    await keep(5, '2026-11-10 09:00:00')
    const res = await app.request('/api/captures/5/image')
    expect(res.status).toBe(401)
    expect(Buffer.from(await res.arrayBuffer()).includes(PNG)).toBe(false)
    expect((await app.request('/api/captures/5/image', { headers: { Authorization: 'Bearer nope' } })).status).toBe(401)
  })

  test('GET /api/captures/:id/image works with the session cookie alone, as an <img> sends it', async () => {
    const { app, keep } = await setup()
    await keep(5, '2026-11-10 09:00:00')
    const login = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: json })
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    const res = await app.request('/api/captures/5/image', { headers: { cookie } })
    expect(res.status).toBe(200)
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true)
  })
})
