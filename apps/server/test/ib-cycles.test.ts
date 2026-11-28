import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { ensureCycle, nextCycle } from '../src/domain/ib/cycles'
import type { IbCycleRow, IbRunRow } from '../src/domain/ib/repo-types'
import { makeFakes } from './http-fakes'

const run = (over: Partial<IbRunRow> = {}): IbRunRow => ({
  id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', createdAt: 'x',
  ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, ...over,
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
    f.repos.ibFillRepo.insert({ runId: id, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null })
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
    expect(f.ib.cycles).toHaveLength(1)
  })
})
