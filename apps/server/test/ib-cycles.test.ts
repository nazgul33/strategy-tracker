import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { ensureCycle, nextCycle } from '../src/domain/ib/cycles'
import type { IbCycleRow, IbRunRow } from '../src/domain/ib/repo-types'
import { splitStates } from '../src/domain/ib/splits'
import { cycleViews, planView } from '../src/domain/ib/view'
import { NO_ASSUMED } from './ib-assumed-fixture'
import { makeFakes } from './http-fakes'
import { nyNow } from './ny-now-fixture'

const run = (over: Partial<IbRunRow> = {}): IbRunRow => ({
  id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
  ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null, ...over,
})
const prev = (over: Partial<IbCycleRow> = {}): IbCycleRow => ({
  id: 1, runId: 1, seq: 1, startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0,
  openFillId: 0, createdAt: 'x', ...over,
})

describe('nextCycle', () => {
  const off = run({ compounding: false })
  const on = run({ compounding: true })
  test('compounding off keeps the configured pool and carries the rest as surplus', () => {
    expect(nextCycle(off, prev(), 260_000, '2026-12-09', 2)).toMatchObject({ poolCents: 200_000, surplusCents: 60_000 })
  })
  test('compounding on pools everything', () => {
    expect(nextCycle(on, prev(), 260_000, '2026-12-09', 2)).toMatchObject({ poolCents: 260_000, surplusCents: 0 })
  })
  test('the previous surplus tops the pool up', () => {
    const p = prev({ surplusCents: 50_000 })
    expect(nextCycle(off, p, 180_000, '2026-12-09', 2)).toMatchObject({ poolCents: 200_000, surplusCents: 30_000 })
    expect(nextCycle(on, p, 180_000, '2026-12-09', 2)).toMatchObject({ poolCents: 230_000, surplusCents: 0 })
  })
  test('a smaller reserve than the configured pool becomes the pool', () => {
    expect(nextCycle(off, prev(), 150_000, '2026-12-09', 2)).toMatchObject({ poolCents: 150_000, surplusCents: 0 })
  })
  test('a pool below the splits is no cycle', () => {
    expect(nextCycle(off, prev(), 10, '2026-12-09', 2)).toBeNull()
  })
  test('the row carries the sequence, the start, the fill mark and the run as it is now', () => {
    const changed = run({ splits: 30, volatilityPpm: 100_000, costPpm: 10_000 })
    const p = prev()
    expect(nextCycle(changed, p, 200_000, '2026-12-09', 7)).toEqual({
      runId: 1, seq: 2, startDate: '2026-12-09', poolCents: 200_000, surplusCents: 0, splits: 30, volatilityPpm: 100_000, costPpm: 10_000, openFillId: 7,
    })
    expect(p).toMatchObject({ splits: 20, volatilityPpm: 150_000, costPpm: 0 })
  })
})

async function endedRun() {
  const f = makeFakes()
  const id = await f.repos.ibRunRepo.create({
    ...defaultIbSettings('TQQQ', 200_000), splits: 20, ticker: 'TQQQ', name: 'ib', costPpm: 0, startDate: '2026-12-07',
  })
  const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
    f.repos.ibFillRepo.insert({ runId: id, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
  await fill('buy', 110_000n, '2026-12-07')
  const sellId = await fill('sell', 120_000n, '2026-12-08')
  const get = async () => (await f.repos.ibRunRepo.get(id))!
  return { f, id, sellId, get }
}

describe('ensureCycle', () => {
  test('opens the next cycle on the morning the old one ended', async () => {
    const { f, id, sellId, get } = await endedRun()
    const r = await ensureCycle(await get(), f.repos, '2026-12-10')
    expect(r.cycle).toMatchObject({ runId: id, seq: 2, startDate: '2026-12-09', openFillId: sellId, poolCents: 200_000, surplusCents: 900 })
    expect(r.morning).toMatchObject({ kind: 'first-buy', date: '2026-12-10' })
    expect(r.waiting).toBe(false)
    expect(r.parts.cycles).toHaveLength(2)
    expect(f.ib.cycles).toHaveLength(2)
  })
  test('calling it again opens nothing', async () => {
    const { f, get } = await endedRun()
    await ensureCycle(await get(), f.repos, '2026-12-10')
    const r = await ensureCycle(await get(), f.repos, '2026-12-10')
    expect(r.cycle.seq).toBe(2)
    expect(f.ib.cycles).toHaveLength(2)
  })
  test('a target before the end opens nothing', async () => {
    const { f, get } = await endedRun()
    const r = await ensureCycle(await get(), f.repos, '2026-12-08')
    expect(r.cycle.seq).toBe(1)
    expect(f.ib.cycles).toHaveLength(1)
  })
  test('the new cycle takes the run as changed since; the old row keeps its own', async () => {
    const { f, get } = await endedRun()
    Object.assign(f.ib.runs[0]!, { splits: 30, volatilityPpm: 100_000, costPpm: 10_000 })
    await ensureCycle(await get(), f.repos, '2026-12-10')
    expect(f.ib.cycles[0]).toMatchObject({ seq: 1, splits: 20, volatilityPpm: 150_000, costPpm: 0 })
    expect(f.ib.cycles[1]).toMatchObject({ seq: 2, splits: 30, volatilityPpm: 100_000, costPpm: 10_000 })
  })
  test('without a pool for the next cycle the ended morning comes back', async () => {
    const { f, get } = await endedRun()
    f.ib.fills[1]!.price = 1n
    f.ib.fills[0]!.price = 2_000_000_000n
    const r = await ensureCycle(await get(), f.repos, '2026-12-10')
    expect(r.morning.kind).toBe('cycle-ended')
    expect(r.waiting).toBe(false)
    expect(f.ib.cycles).toHaveLength(1)
  })
})

/** A run started on 2026-12-01 whose ticker has one split recorded and not answered. */
async function splitRun(split: { effectiveOn: string; numerator: number; denominator: number }) {
  const f = makeFakes()
  const id = await f.repos.ibRunRepo.create({
    ...defaultIbSettings('TQQQ', 200_000), splits: 20, ticker: 'TQQQ', name: 'ib', costPpm: 0, startDate: '2026-12-01',
  })
  await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', ...split }, [])
  const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string) =>
    f.repos.ibFillRepo.insert({ runId: id, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
  const get = async () => (await f.repos.ibRunRepo.get(id))!
  return { f, id, fill, get }
}

describe('ensureCycle with an unanswered split', () => {
  // 10 shares bought at 100.00, a 2-for-1 split assumed from 2026-12-03, 20 shares sold at 60.00.
  async function soldOut() {
    const s = await splitRun({ effectiveOn: '2026-12-03', numerator: 2, denominator: 1 })
    await s.fill('buy', 10, 1_000_000n, '2026-12-02')
    const sellId = await s.fill('sell', 20, 600_000n, '2026-12-04')
    return { ...s, sellId }
  }

  test('a sold-out cycle with an unanswered split opens no cycle and is waiting', async () => {
    const { f, get } = await soldOut()
    const r = await ensureCycle(await get(), f.repos, '2026-12-07')
    expect(r.waiting).toBe(true)
    expect(r.cycle.seq).toBe(1)
    expect(r.morning).toMatchObject({ kind: 'cycle-ended', date: '2026-12-07' })
    expect(r.parts.cycles).toHaveLength(1)
    expect(f.ib.cycles).toHaveLength(1)
    expect((await ensureCycle(await get(), f.repos, '2026-12-08')).waiting).toBe(true)
    expect(f.ib.cycles).toHaveLength(1)
  })

  test('a target before the sell-out is not waiting', async () => {
    const { f, get } = await soldOut()
    const r = await ensureCycle(await get(), f.repos, '2026-12-04')
    expect(r.waiting).toBe(false)
    expect(r.morning.kind).not.toBe('cycle-ended')
    expect(r.morning.books.shares).toBe(20)
    expect(f.ib.cycles).toHaveLength(1)
  })

  test('answering the split lets the next cycle open with the pool from the booked fills', async () => {
    const { f, id, sellId, get } = await soldOut()
    const now = nyNow('2026-12-07', '10:00')
    await ensureCycle(await get(), f.repos, '2026-12-07')
    await addIbCorrection(await get(), { kind: 'split', effectiveOn: '2026-12-03' }, { repos: f.repos, now }, { acceptCycleEnd: true })
    expect(f.ib.cycles).toHaveLength(2)
    expect(f.ib.cycles[1]).toMatchObject({ runId: id, seq: 2, startDate: '2026-12-07', openFillId: sellId, poolCents: 200_000, surplusCents: 20_000 })
    const r = await ensureCycle(await get(), f.repos, '2026-12-07')
    expect(r.waiting).toBe(false)
    expect(r.cycle.seq).toBe(2)
    expect(r.morning).toMatchObject({ kind: 'first-buy', date: '2026-12-07' })
    expect(cycleViews(r.parts)[0]).toMatchObject({ seq: 1, ended: true, realizedCents: 20_000 })
  })

  test('a 1-for-20 reverse split that floors 10 shares to 0 after a sell is waiting, not ended', async () => {
    const { f, fill, get } = await splitRun({ effectiveOn: '2026-12-04', numerator: 1, denominator: 20 })
    await fill('buy', 20, 500_000n, '2026-12-02')
    await fill('sell', 10, 600_000n, '2026-12-03')
    const r = await ensureCycle(await get(), f.repos, '2026-12-07')
    expect(r.waiting).toBe(true)
    expect(r.cycle.seq).toBe(1)
    expect(r.morning).toMatchObject({ kind: 'cycle-ended', date: '2026-12-04', books: { shares: 0 } })
    expect(f.ib.cycles).toHaveLength(1)

    // Once the split is answered the same end is a booked one.
    await addIbCorrection(await get(), { kind: 'split', effectiveOn: '2026-12-04' }, { repos: f.repos, now: nyNow('2026-12-07', '10:00') }, { acceptCycleEnd: true })
    expect(f.ib.cycles).toHaveLength(2)
    expect(f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-04' })
  })

  test('an unanswered split dated before the end morning that met no shares (the buy came after it) still holds the next cycle', async () => {
    const { f, fill, get } = await splitRun({ effectiveOn: '2026-12-02', numerator: 2, denominator: 1 })
    await fill('buy', 10, 1_000_000n, '2026-12-03')
    await fill('sell', 10, 1_100_000n, '2026-12-04')
    const r = await ensureCycle(await get(), f.repos, '2026-12-07')
    expect(r.waiting).toBe(true)
    expect(r.cycle.seq).toBe(1)
    expect(r.morning).toMatchObject({ kind: 'cycle-ended', date: '2026-12-07' })
    expect(f.ib.cycles).toHaveLength(1)
    expect(splitStates(r.parts, r.parts.corrections)).toMatchObject([{ effectiveOn: '2026-12-02', answer: null }])
  })

  test('an unanswered split dated on or after the end morning does not hold the next cycle', async () => {
    // 10 shares bought and sold: the cycle ends on the morning of 2026-12-07 whatever the two splits say.
    const { f, fill, get } = await splitRun({ effectiveOn: '2026-12-07', numerator: 2, denominator: 1 })
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 3, denominator: 1 }, [])
    await fill('buy', 10, 1_000_000n, '2026-12-02')
    const sellId = await fill('sell', 10, 1_100_000n, '2026-12-04')
    const r = await ensureCycle(await get(), f.repos, '2026-12-08')
    expect(r.waiting).toBe(false)
    expect(f.ib.cycles).toHaveLength(2)
    expect(r.cycle).toMatchObject({ seq: 2, startDate: '2026-12-07', openFillId: sellId, poolCents: 200_000, surplusCents: 10_000 })
    expect(r.morning).toMatchObject({ kind: 'first-buy', date: '2026-12-08' })
    expect(splitStates(r.parts, r.parts.corrections)).toMatchObject([
      { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1, answer: null },
      { effectiveOn: '2026-12-08', ratioNum: 3, ratioDen: 1, answer: null },
    ])
    expect(cycleViews(r.parts)[0]).toMatchObject({ seq: 1, ended: true, realizedCents: 10_000 })
  })

  test('a run that cannot fund another cycle stays no-funds when a later split is recorded', async () => {
    const { f, get } = await endedRun()
    f.ib.fills[1]!.price = 1n
    f.ib.fills[0]!.price = 2_000_000_000n
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-09', numerator: 2, denominator: 1 }, [])
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-10', numerator: 2, denominator: 1 }, [])
    const run = await get()
    const r = await ensureCycle(run, f.repos, '2026-12-10')
    expect(r.waiting).toBe(false)
    expect(r.morning).toMatchObject({ kind: 'cycle-ended', date: '2026-12-09' })
    expect(f.ib.cycles).toHaveLength(1)
    expect(planView({ run, cycle: r.cycle, morning: r.morning, storedRef: null, date: '2026-12-10', waiting: r.waiting, ...NO_ASSUMED }).blocked).toBe('no-funds')
  })
})
