import { describe, test, expect, spyOn } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, loginAs, createRun } from './http-fakes'
import { seedRead } from './read-seed'
import type { NewCaptureRead } from '../src/domain/vision-records-types'

const D = '2026-11-10' // makeDeps().today()
const SEED = { cashCents: 50000, buckets: [{ shares: 10, buyPrice: '100.0000', filledOn: '2026-11-02' }, { shares: 10, buyPrice: '88.0000', filledOn: '2026-11-04' }] }

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const newRun = (name: string) => createRun(app, auth, { name, ticker: 'AAPL', costPpm: 0, poolCents: 100000, seed: SEED })
  const runId = await newRun('r1')
  await f.repos.orderRepo.insertMany([
    { runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1030000n, shares: 10, status: 'open' },
    { runId, tradeDate: D, kind: 'stop_sell', bucketIdx: 0, limitPrice: 970000n, shares: 10, status: 'open' },
    { runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 1, limitPrice: 910000n, shares: 10, status: 'open' },
    { runId, tradeDate: D, kind: 'stop_sell', bucketIdx: 1, limitPrice: 854000n, shares: 10, status: 'open' },
  ])
  // `read`: what vision read for the row (its capture_reads row), when the test needs one.
  const addPending = async (extra: Record<string, unknown> = {}, run = runId, read: Partial<NewCaptureRead> | null = null) => {
    const id = await f.repos.pendingRepo.insert({ runId: run, captureId: null, bucketIdx: null, side: 'sell', ticker: 'AAPL', shares: 10, price: 965000n, fee: null, filledOn: D, status: 'pending', ...extra })
    if (read !== null) await seedRead(f.records.captureReadRepo, 'mr', id, { side: 'sell', shares: 10, price: 965000n, filledOn: D, ...read })
    return id
  }
  const list = async () => (await app.request('/api/mr/pending', { headers: auth })).json()
  return { f, app, auth, runId, newRun, addPending, list }
}

describe('GET /api/mr/pending bucket choices', () => {
  test('a sell row\'s held buckets carry the buy price and date and the fill day\'s target and stop', async () => {
    const { addPending, list } = await setup()
    await addPending()
    const rows = await list()
    expect(rows[0].heldBuckets).toEqual([
      { index: 0, shares: 10, buyPrice: '1000000', boughtOn: '2026-11-02', target: '1030000', stop: '970000', matchesOrder: false },
      { index: 1, shares: 10, buyPrice: '880000', boughtOn: '2026-11-04', target: '910000', stop: '854000', matchesOrder: false },
    ])
  })

  test('the bucket whose order the screenshot showed is marked', async () => {
    const { addPending, list } = await setup()
    await addPending({}, undefined, { orderType: '매도/LOC', orderPrice: 910000n, orderPriceRead: true, orderedShares: 10 })
    const rows = await list()
    expect(rows[0].heldBuckets.map((b: any) => b.matchesOrder)).toEqual([false, true])
  })

  test('each row is read against its own fill day', async () => {
    const { f, runId, addPending, list } = await setup()
    await f.repos.orderRepo.insertMany([{ runId, tradeDate: '2026-11-09', kind: 'sell_loc', bucketIdx: 0, limitPrice: 1020000n, shares: 10, status: 'stale' }])
    await addPending({ filledOn: '2026-11-09' })
    await addPending()
    const rows = await list()
    expect(rows.map((r: any) => r.heldBuckets.map((b: any) => b.target))).toEqual([['1020000', null], ['1030000', '910000']])
  })

  test('a buy row\'s mergeable buckets carry the buy price and date and no order data', async () => {
    const { addPending, list } = await setup()
    await addPending({ side: 'buy', shares: 3 })
    const rows = await list()
    expect(rows[0].mergeableBuckets).toEqual([
      { index: 0, shares: 10, buyPrice: '1000000', boughtOn: '2026-11-02', target: null, stop: null, matchesOrder: false },
      { index: 1, shares: 10, buyPrice: '880000', boughtOn: '2026-11-04', target: null, stop: null, matchesOrder: false },
    ])
  })

  test('a row lists the empty buckets a buy can start, and a pending buy confirmed with one starts it', async () => {
    const { f, app, auth, runId, addPending, list } = await setup()
    const id = await addPending({ side: 'buy', shares: 3, price: 900000n })
    const rows = await list()
    const empty = rows[0].emptyBuckets as number[]
    expect(empty.length).toBeGreaterThan(0)
    expect(empty).toEqual(f.states.get(runId)!.buckets.filter((b) => b.state === 'empty').map((b) => b.index).sort((a, b) => a - b))
    expect(empty).not.toContain(0)
    const res = await app.request(`/api/mr/pending/${id}/confirm`, { method: 'POST', body: JSON.stringify({ overrides: { bucketIdx: empty[1] } }), headers: { 'content-type': 'application/json', ...auth } })
    expect(res.status).toBe(200)
    const started = f.states.get(runId)!.buckets[empty[1]!]!
    expect(started).toMatchObject({ state: 'held', shares: 3 })
  })

  test('a failing order read is logged once; the buckets are listed without order data and needsBucket is false', async () => {
    const { f, addPending, app, auth } = await setup()
    await addPending()
    f.repos.orderRepo.listForRunFrom = async () => { throw new Error('db down') }
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await app.request('/api/mr/pending', { headers: auth })
      expect(res.status).toBe(200)
      const rows = await res.json()
      expect(rows[0].heldBuckets.map((b: any) => [b.index, b.buyPrice, b.target, b.stop])).toEqual([[0, '1000000', null, null], [1, '880000', null, null]])
      expect(rows[0].needsBucket).toBe(false)
      expect(logged).toHaveBeenCalledTimes(1)
    } finally {
      logged.mockRestore()
    }
  })
})

describe('GET /api/mr/pending when one run cannot be read', () => {
  test('the other runs are listed with their buckets; that run\'s rows have no bucket hint; the failure is logged', async () => {
    const { f, app, auth, runId, newRun, addPending } = await setup()
    const broken = await newRun('r2')
    await addPending({}, runId)
    await addPending({}, broken)
    const loadState = f.repos.bucketRepo.loadState.bind(f.repos.bucketRepo)
    f.repos.bucketRepo.loadState = async (id: number) => {
      if (id === broken) throw new Error('state down')
      return loadState(id)
    }
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await app.request('/api/mr/pending', { headers: auth })
      expect(res.status).toBe(200)
      const rows = await res.json()
      expect(rows.map((r: any) => [r.runId, r.heldBuckets.length, r.mergeableBuckets.length, r.needsBucket])).toEqual([[runId, 2, 2, true], [broken, 0, 0, false]])
      expect(logged).toHaveBeenCalledTimes(1)
      expect(logged.mock.calls[0]![1]).toEqual({ runId: broken })
    } finally {
      logged.mockRestore()
    }
  })
})
