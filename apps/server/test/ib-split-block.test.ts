import { describe, expect, test } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { loadIbParts } from '../src/domain/ib/load'
import type { IbRefPriceRow } from '../src/domain/ib/repo-types'
import { splitBlockFor, splitBooksFault } from '../src/domain/ib/split-block'
import { makeFakes } from './http-fakes'
import { addIbRun, IB_PREV, IB_TODAY, ibFill, seedCloses } from './ib-day-fixture'

const SPLIT_DAY = '2026-12-08'
const ORDER_DAY = '2026-12-11'
const NO_BAND: IbRefPriceRow = { ticker: 'TQQQ', tradeDate: IB_TODAY, price: 1_010_000n, source: 'premarket', pricedAt: null }
const JUMP: IbRefPriceRow = { ...NO_BAND, price: 505_000n }

/** A run since 2026-12-01 with 10 shares bought at 100.0000 on 12-02 and a sale of `sold` shares on 12-10; `morning` is the healthy run's own, read on 12-08. */
async function setup(o: { sold?: number; soldOn?: string } = {}) {
  const f = makeFakes()
  const runId = await addIbRun(f, 'TQQQ', 'Tq', '2026-12-01')
  await ibFill(f, runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedCloses(f, 'TQQQ', [[IB_PREV, 1_000_000n]])
  const { morning } = await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, IB_TODAY)
  if (o.sold) await ibFill(f, runId, 'sell', o.sold, 1_000_000n, o.soldOn ?? '2026-12-10')
  const provider = (day: string, n: number, d: number) => f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: day, numerator: n, denominator: d }, [])
  const owner = (day: string, n: number, d: number) => f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: day, numerator: n, denominator: d })
  const parts = async () => loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, ORDER_DAY)
  return { f, runId, morning, provider, owner, parts }
}

describe('splitBooksFault and the books block', () => {
  test('books: a 1-for-10 split between a buy of 10 and a booked sell of 8 is { kind: books, effectiveOn, 1, 10, fault: negative-shares }', async () => {
    const s = await setup({ sold: 8 })
    await s.provider(SPLIT_DAY, 1, 10)
    const parts = await s.parts()
    const cycle = parts.cycles.at(-1)!
    expect(splitBooksFault(parts, cycle)).toEqual({ effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' })
    expect(splitBlockFor(parts, null, s.morning, ORDER_DAY, IB_TODAY)).toEqual({ kind: 'books', effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' })
  })

  test('books: the oldest unanswered split is the one named', async () => {
    const s = await setup({ sold: 8, soldOn: '2026-12-10' })
    await s.provider('2026-12-09', 1, 10)
    await s.provider(SPLIT_DAY, 1, 2)
    expect(splitBooksFault(await s.parts(), (await s.parts()).cycles.at(-1)!)).toMatchObject({ effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 2 })
  })

  test('books: an answered split, or books that fail without the assumed split too, is no books block', async () => {
    const answered = await setup({ sold: 8 })
    await answered.provider(SPLIT_DAY, 1, 10)
    await answered.f.repos.ibCorrectionRepo.insert({ runId: answered.runId, kind: 'split', effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 10, shares: null, avgPrice: null, amountCents: null, note: null })
    const p1 = await answered.parts()
    expect(splitBooksFault(p1, p1.cycles.at(-1)!)).toBeNull()
    expect(splitBlockFor(p1, null, answered.morning, ORDER_DAY, IB_TODAY)).toBeNull()

    const alone = await setup({ sold: 11, soldOn: '2026-12-07' })
    await alone.provider(SPLIT_DAY, 1, 10)
    const p2 = await alone.parts()
    expect(splitBooksFault(p2, p2.cycles.at(-1)!)).toBeNull()
    expect(splitBlockFor(p2, null, alone.morning, ORDER_DAY, IB_TODAY)).toBeNull()

    const fine = await setup({ sold: 8 })
    await fine.provider(SPLIT_DAY, 2, 1)
    const p3 = await fine.parts()
    expect(splitBooksFault(p3, p3.cycles.at(-1)!)).toBeNull()
  })

  test('an earlier cycle has no assumed split, so it has no fault', async () => {
    const s = await setup({ sold: 8 })
    await s.provider(SPLIT_DAY, 1, 10)
    const parts = await s.parts()
    expect(splitBooksFault({ ...parts, cycles: [...parts.cycles, { ...parts.cycles[0]!, id: 99, seq: 2, startDate: '2026-12-15' }] }, parts.cycles[0]!)).toBeNull()
  })
})

describe('splitBlockFor', () => {
  test('merge comes before books and jump', async () => {
    const s = await setup({ sold: 8 })
    await s.owner(SPLIT_DAY, 1, 10)
    await s.provider('2026-12-09', 1, 10)
    const parts = await s.parts()
    expect(splitBlockFor(parts, JUMP, s.morning, IB_TODAY, IB_TODAY)).toEqual({ kind: 'merge', ownerOn: SPLIT_DAY, providerOn: '2026-12-09', ratioNum: 1, ratioDen: 10 })
  })

  test('books comes before jump; with neither, a jump; with none, null', async () => {
    const s = await setup({ sold: 8 })
    await s.provider(SPLIT_DAY, 1, 10)
    expect(splitBlockFor(await s.parts(), JUMP, s.morning, IB_TODAY, IB_TODAY)).toMatchObject({ kind: 'books' })

    const flat = await setup()
    const parts = await flat.parts()
    expect(splitBlockFor(parts, JUMP, flat.morning, IB_TODAY, IB_TODAY)).toEqual({ kind: 'jump', ratioNum: 2, ratioDen: 1, lastClose: 1_000_000n, price: 505_000n })
    expect(splitBlockFor(parts, NO_BAND, flat.morning, IB_TODAY, IB_TODAY)).toBeNull()
    expect(splitBlockFor(parts, null, flat.morning, IB_TODAY, IB_TODAY)).toBeNull()
  })

  test('a pair whose days both lie before the latest cycle does not touch the run', async () => {
    const s = await setup()
    await s.owner('2026-11-20', 2, 1)
    await s.provider('2026-11-23', 2, 1)
    expect(splitBlockFor(await s.parts(), null, s.morning, IB_TODAY, IB_TODAY)).toBeNull()
  })
})
