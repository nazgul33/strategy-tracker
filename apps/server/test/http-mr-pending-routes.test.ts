import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs, createRun, seedTwoHeldBuckets } from './http-fakes'
import type { NewCaptureRead } from '../src/domain/vision-records-types'
async function setup(costPpm = 5000) {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const runId = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm, poolCents: 1000000 })
  // `read`: what vision read for the row (its capture_reads row), when the test needs one.
  const addPending = async (extra: Record<string, unknown> = {}, read: Partial<NewCaptureRead> | null = null) => {
    const id = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10', status: 'pending', ...extra })
    if (read !== null) {
      await f.records.captureReadRepo.insertMany([{
        visionCallId: 1, captureId: (extra.captureId as number | null | undefined) ?? null, position: id, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10', orderType: null, orderPrice: null, orderPriceRead: false,
        orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: 'mr', pendingId: id, correctionId: null, cites: null, setAsideUntil: null, ...read,
      }])
    }
    return id
  }
  const addImage = (captureId: number) => f.repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('png-bytes'), byteLen: 9 })
  const post = (path: string, body?: unknown) => app.request(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers: { ...json, ...auth } })
  return { f, app, auth, runId, addPending, addImage, post }
}

describe('http pending reject refusal', () => {
  test('a decision write that throws answers 422 with the message, like confirm, and decides nothing', async () => {
    const { f, addPending, addImage, post } = await setup()
    await addImage(7)
    await addImage(8)
    const confirmId = await addPending({ captureId: 7 }, {})
    const rejectId = await addPending({ captureId: 8 }, {})
    f.records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    const confirmed = await post(`/api/mr/pending/${confirmId}/confirm`, { keepImage: true })
    expect(confirmed.status).toBe(422)
    expect(await confirmed.json()).toEqual({ error: 'decision-down' })
    const rejected = await post(`/api/mr/pending/${rejectId}/reject`, { keepImage: true })
    expect(rejected.status).toBe(422)
    expect(await rejected.json()).toEqual({ error: 'decision-down' })
    expect((await f.repos.pendingRepo.get(rejectId))!.status).toBe('pending')
    expect((await f.repos.pendingRepo.get(confirmId))!.status).toBe('pending')
    expect(f.fills).toHaveLength(0)
  })
})

describe('http pending validation order', () => {
  test('a malformed override on an already handled row is 409 not-pending, not 422', async () => {
    const { f, addPending, post } = await setup()
    const pid = await addPending()
    expect((await post(`/api/mr/pending/${pid}/reject`)).status).toBe(200)
    for (const overrides of [{ side: 'hold' }, { feeCents: -1 }]) {
      const res = await post(`/api/mr/pending/${pid}/confirm`, { overrides })
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'not-pending' })
    }
    expect(f.fills).toHaveLength(0)
  })
})

describe('GET /api/mr/pending needsBucket and today', () => {
  const SELL = { side: 'sell', shares: 10, price: 965000n, filledOn: '2026-11-10' }
  const STOP = { orderType: '매도/STOP(시장가)', orderPrice: 0n, orderPriceRead: true, orderedShares: 10 }
  const list = async (app: any, auth: Record<string, string>) => (await app.request('/api/mr/pending', { headers: auth })).json()

  test('an untyped sell among two possible buckets needs one; a typed sell, a buy and a sell dated after today do not; every row carries the server date', async () => {
    const { f, app, auth, runId, addPending } = await setup()
    await seedTwoHeldBuckets(f, runId)
    await addPending(SELL)
    await addPending(SELL, { side: 'sell', ...STOP })
    await addPending({ side: 'buy', shares: 3 })
    await addPending({ ...SELL, filledOn: '2026-11-11' })
    const rows = await list(app, auth)
    expect(rows.map((r: any) => r.needsBucket)).toEqual([true, false, false, false])
    expect(rows.map((r: any) => r.today)).toEqual(Array(4).fill('2026-11-10'))
    expect(rows[3].filledOn).toBe('2026-11-11')
  })

  test('a row whose run is gone is listed with no buckets, the default cost ppm and needsBucket false, and nothing is loaded for it', async () => {
    const { f, app, auth, runId, addPending } = await setup()
    await f.repos.pendingRepo.insert({ runId: 999, captureId: null, bucketIdx: null, side: 'sell', ticker: 'AAPL', shares: 10, price: 965000n, fee: null, filledOn: '2026-11-10', status: 'pending' })
    await addPending()
    const stateCalls: number[] = []
    const orderCalls: number[] = []
    const loadState = f.repos.bucketRepo.loadState.bind(f.repos.bucketRepo)
    const listForRunFrom = f.repos.orderRepo.listForRunFrom.bind(f.repos.orderRepo)
    f.repos.bucketRepo.loadState = async (id: number) => { stateCalls.push(id); return loadState(id) }
    f.repos.orderRepo.listForRunFrom = async (id: number, from: string) => { orderCalls.push(id); return listForRunFrom(id, from) }
    const rows = await list(app, auth)
    expect(rows[0]).toMatchObject({ runId: 999, needsBucket: false, heldBuckets: [], costPpm: makeDeps(f).defaultSettings.defaultCostPpm })
    expect(stateCalls).toEqual([runId])
    expect(orderCalls).toEqual([])
  })
})

describe('GET /api/mr/pending run lookup', () => {
  test('looks each distinct run up once, concurrently', async () => {
    const { f, app, auth, runId, addPending } = await setup(5000)
    const otherRun = await createRun(app, auth, { name: 'r2', ticker: 'AAPL', costPpm: 250, poolCents: 1000000 })
    await addPending()
    await addPending()
    await f.repos.pendingRepo.insert({ runId: otherRun, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10', status: 'pending' })

    const calls: number[] = []
    let inFlight = 0
    let maxInFlight = 0
    const get = f.repos.runRepo.get.bind(f.repos.runRepo)
    f.repos.runRepo.get = async (id: number) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await Promise.resolve()
      await Promise.resolve()
      inFlight -= 1
      calls.push(id)
      return get(id)
    }

    const stateCalls: number[] = []
    const loadState = f.repos.bucketRepo.loadState.bind(f.repos.bucketRepo)
    f.repos.bucketRepo.loadState = async (id: number) => {
      stateCalls.push(id)
      return loadState(id)
    }

    const rows = await (await app.request('/api/mr/pending', { headers: auth })).json()
    expect(calls.sort()).toEqual([runId, otherRun].sort())
    expect(stateCalls.sort()).toEqual([runId, otherRun].sort())
    expect(maxInFlight).toBe(2)
    expect(rows.map((r: any) => r.costPpm)).toEqual([5000, 5000, 250])
  })
})
