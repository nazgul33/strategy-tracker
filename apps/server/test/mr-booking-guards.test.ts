import { describe, test, expect } from 'bun:test'
import { emptyState, applyBuyFill, DomainError } from '@st/core'
import { parseUsd } from '@st/core/money'
import type { ExtractResult } from '@st/ingest'
import {
  ingestMrCapture, confirmMrPendingFill, seedMrRun, cancelMrOrder,
  type BookingDeps, type FillBookingDeps,
} from '../src/domain/mr/booking'
import { withRunLock } from '../src/domain/run-lock'
import { fakeRepos, serializeState, silentNotifier } from './booking-fakes'
import { tick } from './deferred'

describe('booking', () => {
  test('(i) double-confirm throws and over-size sell throws', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: '2026-11-06', notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'r9', poolCents: 1000000, costPpm: 100, initialRunState: emptyState(10) as any })
    const st0 = await f.repos.bucketRepo.loadState(runId); st0.cashCents = 1000000; await f.repos.bucketRepo.saveState(runId, st0)
    const img = { base64: 'IIII', mime: 'image/png' }
    const ext: ExtractResult = { ok: true, fills: [{ side: 'buy', ticker: 'AAPL', shares: 5, price: '10.00' }] }
    const out = await ingestMrCapture(runId, img, ext, deps) as any
    const pid = out.pending[0].id
    await confirmMrPendingFill(pid, null, deps)
    // double confirm throws
    let threw = false
    try { await confirmMrPendingFill(pid, null, deps) } catch { threw = true }
    expect(threw).toBe(true)
    // over-size sell throws DomainError with state unchanged
    const stateBefore = await f.repos.bucketRepo.loadState(runId)
    const img2 = { base64: 'JJJJ', mime: 'image/png' }
    const ext2: ExtractResult = { ok: true, fills: [{ side: 'sell', ticker: 'AAPL', shares: 100, price: '10.00' }] }
    const out2 = await ingestMrCapture(runId, img2, ext2, deps) as any
    let err: any = null
    try { await confirmMrPendingFill(out2.pending[0].id, { filledOn: '2026-11-06' }, deps) } catch (e) { err = e }
    expect(err).toBeInstanceOf(DomainError)
    const stateAfter = await f.repos.bucketRepo.loadState(runId)
    expect(serializeState(stateAfter)).toBe(serializeState(stateBefore))
  })

  test('race path duplicate', async () => {
    const f = fakeRepos()
    const deps: BookingDeps = { repos: f.repos, today: '2026-11-06' }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'race', poolCents: 1000, costPpm: 100, initialRunState: emptyState(2) })
    const img = { base64: 'RACE', mime: 'image/png' }
    const ext: ExtractResult = { ok: true, fills: [{ side: 'buy', ticker: 'AAPL', shares: 1, price: '1.00' }] }
    await ingestMrCapture(runId, img, ext, deps)
    const origInsert = f.repos.captureRepo.insert
    let calls = 0
    f.repos.captureRepo.insert = async (c: any) => {
      calls++
      if (calls === 1) return { inserted: false }
      return origInsert(c)
    }
    const img2 = { base64: 'RACE2', mime: 'image/png' }
    const res = await ingestMrCapture(runId, img2, ext, deps)
    expect(res).toBe('duplicate')
    f.repos.captureRepo.insert = origInsert
  })

  test('concurrent confirms on one run serialize', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: '2026-11-06', notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'cc', poolCents: 1_000_000, costPpm: 100, initialRunState: emptyState(2) })
    const pid1 = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 5, price: parseUsd('10.00'), fee: null, filledOn: '2026-11-06', status: 'pending' })
    const pid2 = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 5, price: parseUsd('10.00'), fee: null, filledOn: '2026-11-05', status: 'pending' })
    let inflight = 0, maxInflight = 0
    const origLoad = f.repos.bucketRepo.loadState
    f.repos.bucketRepo.loadState = async (rid: number) => {
      inflight++
      maxInflight = Math.max(maxInflight, inflight)
      await tick(1)
      const s = await origLoad(rid)
      inflight--
      return s
    }
    await Promise.all([confirmMrPendingFill(pid1, null, deps), confirmMrPendingFill(pid2, null, deps)])
    f.repos.bucketRepo.loadState = origLoad
    expect(maxInflight).toBe(1)
    const idxs = f._stores.fills.map((x: any) => x.bucketIdx).sort((a: number, b: number) => a - b)
    expect(idxs).toEqual([0, 1])
    const state = await f.repos.bucketRepo.loadState(runId)
    expect(state.buckets.filter((b: any) => b.state === 'held').length).toBe(2)
  })

  test('declared fee pending used verbatim', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: '2026-11-06', notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'fee', poolCents: 1000000, costPpm: 100, initialRunState: { buckets: emptyState(2).buckets, cashCents: 1000000, closed: [], ages: {} } })
    const pid = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 5, price: parseUsd('10.00'), fee: 999, filledOn: '2026-11-06', status: 'pending' })
    await confirmMrPendingFill(pid, null, deps)
    const fill = f._stores.fills[0]
    expect(fill.fee).toBe(999)
  })

  test('confirm with ticker mismatch throws and books nothing', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: '2026-11-06', notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'mism', poolCents: 1000000, costPpm: 100, initialRunState: { buckets: emptyState(2).buckets, cashCents: 1000000, closed: [], ages: {} } })
    const stateBefore = serializeState(await f.repos.bucketRepo.loadState(runId))
    const pid = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'ZZZ', shares: 5, price: parseUsd('10.00'), fee: null, filledOn: '2026-11-06', status: 'pending' })
    await expect(confirmMrPendingFill(pid, null, deps)).rejects.toThrow('ticker-mismatch')
    expect(f._stores.fills.length).toBe(0)
    expect(f._stores.pending[0].status).toBe('pending')
    expect(serializeState(await f.repos.bucketRepo.loadState(runId))).toBe(stateBefore)
  })

  test('market_sell matching', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: '2026-11-06', notify: silentNotifier }
    const state = emptyState(10)
    let s = applyBuyFill(state, 2, 10, 100000n, 0, '2026-11-01')
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'ms', poolCents: 1000000, costPpm: 100, initialRunState: { buckets: s.buckets, cashCents: s.cashCents, closed: s.closed, ages: s.ages } })
    await f.repos.orderRepo.insertMany([{ runId, tradeDate: '2026-11-06', kind: 'market_sell', bucketIdx: 2, limitPrice: 0n, shares: 10, status: 'open' }])
    const img = { base64: 'MS', mime: 'image/png' }
    const ext: ExtractResult = { ok: true, fills: [{ side: 'sell', ticker: 'AAPL', shares: 4, price: '1.00' }] }
    const out = await ingestMrCapture(runId, img, ext, deps) as any
    await confirmMrPendingFill(out.pending[0].id, { filledOn: '2026-11-06', price: '1.00' }, deps)
    const st = await f.repos.bucketRepo.loadState(runId)
    expect(st.buckets[2].shares).toBe(6)
    const order = f._stores.orders.find((o) => o.kind === 'market_sell')!
    expect(order.status).toBe('open')
  })

  test('over-size sell with matching order stays open', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: '2026-11-06', notify: silentNotifier }
    const state = emptyState(10)
    let s = applyBuyFill(state, 0, 5, 100000n, 0, '2026-11-01')
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'os', poolCents: 1000000, costPpm: 100, initialRunState: { buckets: s.buckets, cashCents: s.cashCents, closed: s.closed, ages: s.ages } })
    await f.repos.orderRepo.insertMany([{ runId, tradeDate: '2026-11-06', kind: 'sell_loc', bucketIdx: 0, limitPrice: parseUsd('1.00'), shares: 5, status: 'open' }])
    const img = { base64: 'OS', mime: 'image/png' }
    const ext: ExtractResult = { ok: true, fills: [{ side: 'sell', ticker: 'AAPL', shares: 10, price: '1.00' }] }
    const out = await ingestMrCapture(runId, img, ext, deps) as any
    let err: any = null
    try { await confirmMrPendingFill(out.pending[0].id, { filledOn: '2026-11-06', price: '1.00' }, deps) } catch (e) { err = e }
    expect(err).toBeInstanceOf(DomainError)
    const order = f._stores.orders.find((o) => o.kind === 'sell_loc')!
    expect(order.status).toBe('open')
  })

  test('cancelMrOrder rejects unknown, foreign-run, and non-open orders', async () => {
    const f = fakeRepos()
    const deps: BookingDeps = { repos: f.repos, today: '2026-11-11' }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'C2', name: 'c2', poolCents: 100, costPpm: 0 })
    const otherRunId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'C3', name: 'c3', poolCents: 100, costPpm: 0 })
    await f.repos.orderRepo.insertMany([
      { runId: otherRunId, tradeDate: '2026-11-11', kind: 'sell_loc', bucketIdx: 1, limitPrice: 200n, shares: 5, status: 'open' },
      { runId, tradeDate: '2026-11-11', kind: 'sell_loc', bucketIdx: 1, limitPrice: 200n, shares: 5, status: 'filled' },
    ])
    const foreignId = f._stores.orders[0].id
    const filledId = f._stores.orders[1].id
    await expect(cancelMrOrder(runId, 99999, 'other', deps)).rejects.toThrow('order-not-found')
    await expect(cancelMrOrder(runId, foreignId, 'other', deps)).rejects.toThrow('order-not-found')
    await expect(cancelMrOrder(runId, filledId, 'other', deps)).rejects.toThrow('order-not-open')
    // stored rows untouched
    expect(f._stores.orders[0].status).toBe('open')
    expect(f._stores.orders[1].status).toBe('filled')
    expect(f._stores.orders[1].cancelReason).toBeNull()
  })
})

describe('buy bucket selection', () => {
  test('seedMrRun fills 0,1 in order', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: '2026-11-06', notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'next3', poolCents: 1000000, costPpm: 100, initialRunState: emptyState(2) })
    await seedMrRun(runId, { cashCents: 500, buckets: [{ shares: 5, buyPrice: '10.00', filledOn: '2026-11-03' }, { shares: 3, buyPrice: '12.00', filledOn: '2026-11-04' }] }, deps)
    const idxs = f._stores.fills.filter((x: any) => x.runId === runId).map((x: any) => x.bucketIdx)
    expect(idxs).toEqual([0, 1])
  })
})

describe('withRunLock', () => {
  test('serializes by key and survives rejections', async () => {
    const log: string[] = []
    const slow = (s: string, ms: number) => withRunLock(1, async () => { log.push(s + 's'); await tick(ms); log.push(s + 'e') })
    const a = slow('a', 5)
    const b = withRunLock(1, async () => { throw new Error('boom') })
    const c = slow('c', 1)
    await Promise.allSettled([a, b, c])
    expect(log).toEqual(['as', 'ae', 'cs', 'ce'])
    await expect(b).rejects.toThrow('boom')
  })

  test('does not serialize across keys', async () => {
    let active = 0, max = 0
    const j = (id: number) => withRunLock(id, async () => { active++; max = Math.max(max, active); await tick(2); active-- })
    await Promise.all([j(1), j(2)])
    expect(max).toBe(2)
  })
})
