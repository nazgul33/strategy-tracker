import { describe, expect, test } from 'bun:test'
import { loadIbParts } from '../src/domain/ib/load'
import type { IbRefPriceRow } from '../src/domain/ib/repo-types'
import { splitBlockFor, splitBooksFault } from '../src/domain/ib/split-block'
import { makeFakes } from './http-fakes'
import { addIbRun, IB_PREV, IB_TODAY, ibFill, noneCorrection, seedCloses, silence } from './ib-day-fixture'
import { secondSetup } from './ib-second-list-fixture'

const SPLIT_DAY = '2026-12-08'
const ORDER_DAY = '2026-12-11'
const NO_BAND: IbRefPriceRow = { ticker: 'TQQQ', tradeDate: IB_TODAY, price: 1_010_000n, source: 'premarket', pricedAt: null }
const JUMP: IbRefPriceRow = { ...NO_BAND, price: 505_000n }

/** A run since 2026-12-01 with 10 shares bought at 100.0000 on 12-02 and a sale of `sold` shares on 12-10. */
async function setup(o: { sold?: number; soldOn?: string } = {}) {
  const f = makeFakes()
  const runId = await addIbRun(f, 'TQQQ', 'Tq', '2026-12-01')
  await ibFill(f, runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedCloses(f, 'TQQQ', [[IB_PREV, 1_000_000n]])
  if (o.sold) await ibFill(f, runId, 'sell', o.sold, 1_000_000n, o.soldOn ?? '2026-12-10')
  const provider = (day: string, n: number, d: number) => f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: day, numerator: n, denominator: d }, [])
  const owner = (day: string, n: number, d: number) => f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: day, numerator: n, denominator: d })
  const parts = async () => loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, ORDER_DAY)
  return { f, runId, provider, owner, parts }
}

describe('splitBooksFault and the books block', () => {
  test('books: a 1-for-10 split between a buy of 10 and a booked sell of 8 is { kind: books, effectiveOn, 1, 10, fault: negative-shares }', async () => {
    const s = await setup({ sold: 8 })
    await s.provider(SPLIT_DAY, 1, 10)
    const parts = await s.parts()
    const cycle = parts.cycles.at(-1)!
    expect(splitBooksFault(parts, cycle)).toEqual({ effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' })
    expect(splitBlockFor(parts, null, ORDER_DAY, IB_TODAY)).toEqual({ kind: 'books', effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' })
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
    expect(splitBlockFor(p1, null, ORDER_DAY, IB_TODAY)).toBeNull()

    const alone = await setup({ sold: 11, soldOn: '2026-12-07' })
    await alone.provider(SPLIT_DAY, 1, 10)
    const p2 = await alone.parts()
    expect(splitBooksFault(p2, p2.cycles.at(-1)!)).toBeNull()
    expect(splitBlockFor(p2, null, ORDER_DAY, IB_TODAY)).toBeNull()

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
    expect(splitBlockFor(parts, JUMP, IB_TODAY, IB_TODAY)).toEqual({ kind: 'merge', ownerOn: SPLIT_DAY, providerOn: '2026-12-09', ratioNum: 1, ratioDen: 10 })
  })

  test('books comes before jump; with neither, a jump; with none, null', async () => {
    const s = await setup({ sold: 8 })
    await s.provider(SPLIT_DAY, 1, 10)
    expect(splitBlockFor(await s.parts(), JUMP, IB_TODAY, IB_TODAY)).toMatchObject({ kind: 'books' })

    const flat = await setup()
    const parts = await flat.parts()
    expect(splitBlockFor(parts, JUMP, IB_TODAY, IB_TODAY)).toEqual({ kind: 'jump', effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, lastClose: 1_000_000n, price: 505_000n })
    expect(splitBlockFor(parts, NO_BAND, IB_TODAY, IB_TODAY)).toBeNull()
    expect(splitBlockFor(parts, null, IB_TODAY, IB_TODAY)).toBeNull()
  })

  test('a pair whose days both lie before the latest cycle does not touch the run', async () => {
    const s = await setup()
    await s.owner('2026-11-20', 2, 1)
    await s.provider('2026-11-23', 2, 1)
    expect(splitBlockFor(await s.parts(), null, IB_TODAY, IB_TODAY)).toBeNull()
  })
})

describe('the jump block', () => {
  const price = (value: bigint): IbRefPriceRow => ({ ...NO_BAND, price: value })
  /** The block of IB_TODAY's plan with `value` stored for the day. */
  const blockAt = async (s: Awaited<ReturnType<typeof setup>>, value: bigint) => splitBlockFor(await s.parts(), price(value), IB_TODAY, IB_TODAY)
  const TWO_FOR_ONE = { kind: 'jump' as const, effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, lastClose: 1_000_000n, price: 505_000n }

  test('for a run with shares the jump block carries the last close and the price', async () => {
    const s = await setup()
    const pairs: [bigint, [number, number] | null][] = [
      [505_000n, [2, 1]], [500_000n, [2, 1]], [575_000n, [2, 1]], [576_000n, null], [424_000n, null],
      [3_000_000n, [1, 3]], [4_000_000n, [1, 4]], [1_700_000n, [1, 2]], [1_699_000n, null], [1_010_000n, null],
    ]
    const got = []
    for (const [value] of pairs) got.push([value, await blockAt(s, value)])
    expect(got).toEqual(pairs.map(([value, ratio]) => [
      value, ratio === null ? null : { kind: 'jump', effectiveOn: IB_TODAY, ratioNum: ratio[0], ratioDen: ratio[1], lastClose: 1_000_000n, price: value },
    ]))
  })

  test('two stored closes in a split band block the plan too, with no price of the day', async () => {
    const s = await setup()
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 2_000_000n]])
    expect(splitBlockFor(await s.parts(), null, IB_TODAY, IB_TODAY))
      .toEqual({ kind: 'jump', effectiveOn: IB_PREV, ratioNum: 2, ratioDen: 1, lastClose: 2_000_000n, price: 1_000_000n })
  })

  test('the plan of another day than today has none', async () => {
    const s = await setup()
    expect(splitBlockFor(await s.parts(), price(505_000n), ORDER_DAY, IB_TODAY)).toBeNull()
  })

  test('a run with no shares is blocked too', async () => {
    const s = await setup()
    await s.f.repos.ibFillRepo.insert({ runId: s.runId, side: 'sell', shares: 10, price: 1_000_000n, fee: 0, filledOn: '2026-12-03', source: 'manual', orderKind: null, orderPrice: null })
    expect(await blockAt(s, 505_000n)).toEqual(TWO_FOR_ONE)
  })

  test('a run created today is not', async () => {
    const s = await setup()
    s.f.ib.runs.find((r) => r.id === s.runId)!.createdAt = `${IB_TODAY} 10:00:00`
    expect(await blockAt(s, 505_000n)).toBeNull()
  })

  test('after a "no split" it is not', async () => {
    const s = await setup()
    await noneCorrection(s.f, s.runId, IB_TODAY)
    expect(await blockAt(s, 505_000n)).toBeNull()
  })

  test('a split answer dated from the jump\'s day on closes it; a cash correction does not', async () => {
    const s = await setup()
    const entry = { runId: s.runId, effectiveOn: IB_TODAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, note: null }
    await s.f.repos.ibCorrectionRepo.insert({ ...entry, kind: 'cash', amountCents: 100 })
    expect(await blockAt(s, 505_000n)).toEqual(TWO_FOR_ONE)
    await s.f.repos.ibCorrectionRepo.insert({ ...entry, kind: 'split', ratioNum: 2, ratioDen: 1, amountCents: null })
    expect(await blockAt(s, 505_000n)).toBeNull()
  })

  test('the close is read through a recorded split, so the price after it is no jump', async () => {
    const s = await setup()
    await s.owner(IB_TODAY, 2, 1)
    expect(await blockAt(s, 505_000n)).toBeNull()
  })

  // Skipped, a fault not fixed yet: with the split day's stored price still in old terms, the note's "No split" denies the recorded split and sends a list on the old count.
  test.skip('"No split" on the note of a day with a recorded split does not deny that split', async () => {
    const restore = silence()
    try {
      const s = await secondSetup()
      await s.pass('04:31')
      await s.f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }], [], '2026-12-04')
      await s.slot('10:45')
      s.at('11:00')
      await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'active' })
      const sent = s.sent.length
      await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none', effectiveOn: IB_TODAY })
      expect((await s.req('GET', `/api/ib/runs/${s.runId}`)).body.books.shares).toBe(20)
      expect(s.sent.slice(sent)).toEqual([])
    } finally {
      restore()
    }
  })
})
