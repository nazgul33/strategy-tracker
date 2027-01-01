import { describe, expect, it, spyOn } from 'bun:test'
import * as engine from '@st/strategies/infinite-buying'
import { getIbRepos } from '../src/db/repos-ib'
import { assumption } from '../src/domain/ib/assumed'
import type { NewIbFill } from '../src/domain/ib/repo-types'
import { beginWrite, checkWrite, wouldBeFills } from '../src/domain/ib/entry'
import { loadDashboard } from '../src/domain/dashboard'
import * as load from '../src/domain/ib/load'
import { loadIbDetail, loadIbSummaries } from '../src/domain/ib/runs'
import { sliceOf } from '../src/domain/ib/slice'
import { shownRows } from './ib-view-rows'
import { A_DAY, A_NEXT, DAY_ORDERS, assumedSetup, latestCycle, order } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { makeFakes } from './http-fakes'
import { nyNow } from './ny-now-fixture'

/** A run holding 100 shares, with Monday's orders sent and its close stored: Monday is an assumed day with fills. */
async function withAssumedDay() {
  const s = await assumedSetup()
  await s.fill('buy', 100, 315_000n, '2026-12-01')
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  return s
}

/** The engine's judgement of one order: `assumption` makes one call per order of every day it judges. */
function countingAssumeDay() {
  const spy = spyOn(engine, 'ibAssumeDay')
  return { spy, calls: () => spy.mock.calls.length, reset: () => spy.mockClear() }
}

describe('assumption is computed once per read', () => {
  it('one run detail read computes the assumption once', async () => {
    const s = await withAssumedDay()
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const count = countingAssumeDay()
    try {
      const parts = await s.partsAt(A_NEXT)
      count.reset()
      assumption(parts, latestCycle(parts))
      const once = count.calls()
      expect(once).toBeGreaterThan(0)

      count.reset()
      const detail = await loadIbDetail(run, { repos: s.f.repos, now: nyNow(A_NEXT, '05:00') })
      expect(detail.pendingCount).toBe(1)
      expect(count.calls()).toBe(once)

      count.reset()
      await loadIbSummaries({ repos: s.f.repos, now: nyNow(A_NEXT, '05:00') })
      expect(count.calls()).toBe(once)
    } finally {
      count.spy.mockRestore()
    }
  })

  it('sliceOf builds the booked slice once for a day with fills', async () => {
    const s = await withAssumedDay()
    const parts = await s.partsAt(A_NEXT)
    const spy = spyOn(load, 'bookedSliceOf')
    try {
      const slice = sliceOf(parts, latestCycle(parts))
      expect(slice.fills.length).toBeGreaterThan(1)
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('a read after a write in the same flow sees the new fill', async () => {
    const s = await withAssumedDay()
    const now = nyNow(A_NEXT, '05:00')
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const before = await loadIbDetail(run, { repos: s.f.repos, now })
    expect(before.pendingCount).toBe(1)
    // A typed buy dated Monday settles Monday: the assumption read again is the new one.
    await s.fill('buy', 12, 310_200n, A_DAY, 'main')
    const after = await loadIbDetail(run, { repos: s.f.repos, now })
    expect(after.pendingCount).toBe(0)
    expect(after.books.shares).toBe(112)
  })

  it('a flow\'s would-be parts read the new fill while the parts it started from still answer the old value', async () => {
    const s = await withAssumedDay()
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const { parts, target } = await beginWrite(run, { repos: s.f.repos, now: nyNow(A_NEXT, '05:00') })
    const cycle = latestCycle(parts)
    const old = assumption(parts, cycle)
    expect(old.days.map((d) => d.date)).toEqual([A_DAY])

    // What `bookIbFillLocked` builds: the read's parts with the typed fill appended as a would-be row.
    const typed: NewIbFill = {
      runId: s.runId, side: 'buy', shares: 12, price: 310_200n, fee: 0, filledOn: A_DAY, source: 'manual', orderKind: 'main', orderPrice: null, dayPart: 'close',
    }
    const then = { ...parts, fills: [...parts.fills, ...wouldBeFills([typed])] }
    expect(assumption(then, cycle).days).toEqual([])
    expect(() => checkWrite(parts, then, cycle, A_DAY, target)).not.toThrow()

    expect(assumption(parts, cycle)).toBe(old)
    expect(assumption(parts, cycle).days.map((d) => d.date)).toEqual([A_DAY])
  })

  it('the parts a flow changes by copying read their own assumption, and so do explicit corrections', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_DAY, 310_200n)
    const parts = await s.partsAt(A_NEXT)
    const cycle = latestCycle(parts)
    const first = assumption(parts, cycle)
    expect(first.days.map((d) => [d.date, d.flag])).toEqual([[A_DAY, null]])
    // The same parts object and cycle answer the same value.
    expect(assumption(parts, cycle)).toBe(first)

    // A flow that adds a fill makes a copy of the parts (or loads them again): the copy reads its own assumption.
    await s.fill('buy', 12, 310_200n, A_DAY, 'main')
    const then = { ...parts, fills: (await s.partsAt(A_NEXT)).fills }
    expect(assumption(then, cycle).days).toEqual([])
    // The original is a snapshot and still answers as it did.
    expect(assumption(parts, cycle)).toBe(first)

    // Explicit corrections are a would-be write's: all but $100 of the cash taken out leaves too little for Monday's buy, a misfit.
    await s.f.repos.ibCorrectionRepo.insert({
      runId: s.runId, kind: 'cash', effectiveOn: A_NEXT, amountCents: -990_000, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, note: null,
    })
    const drain = (await s.partsAt(A_NEXT)).corrections
    expect(assumption(parts, cycle, drain).days.map((d) => d.flag)).toEqual(['misfit'])
    expect(assumption(parts, cycle)).toBe(first)
    expect(assumption(parts, cycle, parts.corrections)).toBe(first)
  })

  it('GET /pending/view loads the parts once', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_DAY, 310_200n)
    await s.pending({ shares: 12, price: 310_200n })
    // `ibCycleRepo.listForRun` is what `loadIbParts` reads the cycles with: its calls count the loads.
    const listed = spyOn(s.f.repos.ibCycleRepo, 'listForRun')
    const res = await s.req('GET', `/api/ib/runs/${s.runId}/pending/view`)
    expect(res.status).toBe(200)
    expect(shownRows(res.body.groups)).toHaveLength(1)
    expect(listed).toHaveBeenCalledTimes(1)
  })
})

describe('the dashboard reads an IB ticker once', () => {
  it('the closes and the recorded splits of an IB ticker are read once per ticker', async () => {
    const f = makeFakes()
    const ib = (name: string, ticker: string) => ({
      ...engine.defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-11-02',
    })
    const a = await f.repos.ibRunRepo.create(ib('A', 'TQQQ'))
    await f.repos.ibFillRepo.insert({ runId: a, side: 'buy', shares: 4, price: 100_000n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })
    await f.repos.ibRunRepo.create(ib('B', 'TQQQ'))
    await f.repos.ibRunRepo.create(ib('C', 'SOXL'))
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 120_000n }])
    const closes: string[] = []
    const splits: string[] = []
    const repos = {
      ...f.repos,
      priceHistoryRepo: { ...f.repos.priceHistoryRepo, listForTicker: async (t: string, from?: string) => { closes.push(t); return f.repos.priceHistoryRepo.listForTicker(t, from) } },
      priceSplitRepo: { ...f.repos.priceSplitRepo, listForTicker: async (t: string) => { splits.push(t); return f.repos.priceSplitRepo.listForTicker(t) } },
    }
    const d = await loadDashboard({ repos, today: '2026-11-26', expectedClose: '2026-11-25', ibAssumeBefore: '2026-11-27' })
    expect(d.groups[2].runs).toHaveLength(3)
    expect(d.groups[2].runs[0]).toMatchObject({ close: 120_000n, closeDate: '2026-11-25' })
    for (const log of [closes, splits]) {
      expect(log.filter((t) => t === 'TQQQ')).toHaveLength(1)
      expect(log.filter((t) => t === 'SOXL')).toHaveLength(1)
    }
  })
})

describe('latestForDate', () => {
  it('latestForDate selects no MEDIUMTEXT column', async () => {
    let fields: Record<string, unknown> | undefined
    // A database whose select records the columns asked for and answers no row.
    const chain: any = new Proxy(() => chain, { get: (_t, p) => (p === 'then' ? (ok: (v: unknown[]) => void) => ok([]) : () => chain) })
    const db: any = { select: (cols?: Record<string, unknown>) => { fields = cols; return chain } }
    await getIbRepos(db).ibDayLogRepo.latestForDate(1, '2026-12-07', ['morning'])
    expect(fields).toBeDefined()
    expect(Object.keys(fields!).sort()).toEqual(['createdAt', 'delivery', 'engineVersion', 'id', 'kind', 'parts', 'runId', 'tradeDate'])
  })
})
