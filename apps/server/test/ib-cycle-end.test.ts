import { describe, test, expect } from 'bun:test'
import { bookDays, closingOf, endsCycleAfter, horizonOf } from '../src/domain/ib/cycle-end'
import { A_DAY, A_NEXT, A_START, assumedSetup, latestCycle, order } from './ib-assumed-fixture'

const FRI = '2026-12-04'
const WED = '2026-12-09'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
const SELL_2 = order('sell', 'moc', 'quarter', null, 2)
const TAKE_PROFIT = order('sell', 'limit', 'take-profit', 340_000n, 10)

/** Cycle 1 from 2026-12-01 holds 10 shares bought at $30.00 on its first day. */
async function holdingTen() {
  const s = await assumedSetup()
  await s.fill('buy', 10, 300_000n, A_START)
  return s
}

/** The end of the run as the kit's seeded entries leave it, read on `orderDay` with the horizon the write would use. */
async function endOn(s: Awaited<ReturnType<typeof holdingTen>>, orderDay: string, written: string[], saleDay: string | null = null) {
  const parts = await s.partsAt(orderDay)
  return endsCycleAfter(parts, latestCycle(parts), horizonOf(orderDay, written), saleDay)
}

describe('horizonOf', () => {
  test('the later of the order day and the trading day after the newest date written', () => {
    expect(horizonOf(A_NEXT, [A_NEXT])).toBe(WED)
    expect(horizonOf(WED, [A_DAY])).toBe(WED)
    expect(horizonOf(A_NEXT, [])).toBe(A_NEXT)
    expect(horizonOf(A_DAY, [FRI, A_DAY])).toBe(A_NEXT)
    expect(horizonOf(FRI, [FRI])).toBe(A_DAY)
  })
})

describe('endsCycleAfter', () => {
  test('ends: a booked sell-out with no assumed fill after it; book lists the open days before M', async () => {
    const s = await holdingTen()
    // The Friday's close fills a buy and a sell of 2 that cancel out, so the shown books end on the same morning as the booked ones.
    await s.sent(FRI, [BUY_2, SELL_2])
    await s.close(FRI, 310_000n)
    await s.fill('sell', 10, 345_000n, A_DAY, 'quarter')
    const parts = await s.partsAt(WED)
    const end = endsCycleAfter(parts, latestCycle(parts), horizonOf(WED, [A_DAY]), null)
    expect(end).toMatchObject({ ends: { endsOn: A_NEXT, seq: 1 } })
    const book = (end as { ends: { book: Parameters<typeof bookDays>[0] } }).ends.book
    expect(bookDays(book)).toEqual([{
      date: FRI,
      fills: [{ side: 'buy', kind: 'main', shares: 2, price: 310_000n }, { side: 'sell', kind: 'quarter', shares: 2, price: 310_000n }],
    }])
    expect(closingOf(s.runId, latestCycle(parts), book)).toMatchObject({
      cycleId: latestCycle(parts).id, days: [FRI],
      fills: [{ side: 'buy', source: 'assumed', orderKind: 'main', shares: 2 }, { side: 'sell', source: 'assumed', orderKind: 'quarter', shares: 2 }],
    })
  })

  test('ends with a day that has nothing assumed filled: its mark only', async () => {
    const s = await holdingTen()
    await s.sent(FRI, [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.close(FRI, 310_000n)
    await s.fill('sell', 10, 345_000n, A_DAY, 'quarter')
    const end = await endOn(s, WED, [A_DAY])
    expect(end).toMatchObject({ ends: { endsOn: A_NEXT } })
    expect(bookDays((end as { ends: { book: Parameters<typeof bookDays>[0] } }).ends.book)).toEqual([{ date: FRI, fills: [] }])
  })

  test('no end: an assumed buy dated before M keeps the cycle alive in the shown replay', async () => {
    const s = await holdingTen()
    await s.sent(FRI, [BUY_2])
    await s.close(FRI, 310_000n)
    await s.fill('sell', 10, 345_000n, A_DAY, 'quarter')
    expect(await endOn(s, WED, [A_DAY])).toBeNull()
  })

  test('no end: an assumed sell-out that no booked fill carries', async () => {
    const s = await holdingTen()
    await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await s.close(A_DAY, 345_000n, 350_000n)
    expect(await endOn(s, WED, [A_DAY])).toBeNull()
  })

  test('no end: an unanswered split dated before M, or on M while shares were held; the answer is then the end', async () => {
    const s = await holdingTen()
    // A 2-for-1 split recorded for 12-02 turns 10 shares into 20, which are sold on 12-03: the cycle ends on 12-04, after an unanswered split.
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-02', numerator: 2, denominator: 1 }, [], null)
    await s.fill('sell', 20, 330_000n, '2026-12-03', 'quarter')
    expect(await endOn(s, WED, ['2026-12-03'])).toBeNull()
    await s.f.repos.ibCorrectionRepo.insert({ runId: s.runId, kind: 'split', effectiveOn: '2026-12-02', ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null })
    expect(await endOn(s, WED, ['2026-12-03'])).toMatchObject({ ends: { endsOn: '2026-12-04' } })

    // A reverse split on the end morning that takes the shares left: the same.
    const t = await assumedSetup()
    await t.fill('buy', 20, 500_000n, A_START)
    await t.fill('sell', 10, 600_000n, '2026-12-03', 'quarter')
    await t.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 1, denominator: 20 }, [], null)
    expect(await endOn(t, WED, ['2026-12-03'])).toBeNull()
    await t.f.repos.ibCorrectionRepo.insert({ runId: t.runId, kind: 'split', effectiveOn: '2026-12-04', ratioNum: 1, ratioDen: 20, shares: null, avgPrice: null, amountCents: null, note: null })
    expect(await endOn(t, WED, ['2026-12-04'])).toMatchObject({ ends: { endsOn: '2026-12-04' } })
  })

  test('the horizon: a sell-out typed during its own day (target = its day) ends on the next trading day', async () => {
    const s = await holdingTen()
    await s.fill('sell', 10, 345_000n, A_NEXT, 'quarter')
    const parts = await s.partsAt(A_NEXT)
    expect(endsCycleAfter(parts, latestCycle(parts), A_NEXT, null)).toBeNull()
    expect(endsCycleAfter(parts, latestCycle(parts), horizonOf(A_NEXT, [A_NEXT]), null)).toMatchObject({ ends: { endsOn: WED, seq: 1, book: [] } })
  })

  test('blocked: a flagged day before M (flagged, with the flag), the day not counted yet and the order day with its orders out (wait-close)', async () => {
    // The Friday has orders and no stored close, and is older than the newest finished day: flagged.
    const flagged = await holdingTen()
    await flagged.sent(FRI, [BUY_2])
    await flagged.fill('sell', 10, 345_000n, A_DAY, 'quarter')
    expect(await endOn(flagged, WED, [A_DAY])).toEqual({ blocked: { endsOn: A_NEXT, seq: 1, days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] } })

    // 12-08 is the newest finished day with no close yet; the sell-out typed for the order day ends the cycle on 12-10.
    const waiting = await holdingTen()
    await waiting.sent(A_NEXT, [BUY_2])
    await waiting.fill('sell', 10, 345_000n, WED, 'quarter')
    expect(await endOn(waiting, WED, [WED])).toEqual({ blocked: { endsOn: '2026-12-10', seq: 1, days: [{ date: A_NEXT, why: 'wait-close' }] } })

    // The order day's own orders are out and its close is not stored; the fill that ends the cycle is not one that settles that day.
    const today = await holdingTen()
    await today.sent(WED, [TAKE_PROFIT])
    await today.fill('sell', 10, 340_000n, WED, 'take-profit')
    expect(await endOn(today, WED, [WED])).toEqual({ blocked: { endsOn: '2026-12-10', seq: 1, days: [{ date: WED, why: 'wait-close' }] } })
  })

  test('blocked: a take-profit sell-out before its day\'s close is sale-before-close; a quarter sell-out the same morning is an end', async () => {
    const early = await holdingTen()
    await early.sent(A_DAY, [TAKE_PROFIT])
    await early.fill('sell', 10, 340_000n, A_DAY, 'take-profit')
    expect(await endOn(early, A_DAY, [A_DAY], A_DAY)).toEqual({ blocked: { endsOn: A_NEXT, seq: 1, days: [{ date: A_DAY, why: 'sale-before-close' }] } })

    // The same morning, a sell-out of another kind settles its day: nothing waits for the close.
    const quarter = await holdingTen()
    await quarter.sent(A_DAY, [TAKE_PROFIT])
    await quarter.fill('sell', 10, 340_000n, A_DAY, 'quarter')
    expect(await endOn(quarter, A_DAY, [A_DAY], null)).toEqual({ ends: { endsOn: A_NEXT, seq: 1, book: [] } })

    // Once the close is stored, the take-profit sell-out is an end that books its day (the take-profit is the booked fill, so nothing else fills).
    const later = await holdingTen()
    await later.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 2), TAKE_PROFIT])
    await later.close(A_DAY, 345_000n, 350_000n)
    await later.fill('sell', 10, 340_000n, A_DAY, 'take-profit')
    const end = await endOn(later, WED, [A_DAY], A_DAY)
    expect(end).toMatchObject({ ends: { endsOn: A_NEXT, seq: 1 } })
    expect(bookDays((end as { ends: { book: Parameters<typeof bookDays>[0] } }).ends.book)).toEqual([{ date: A_DAY, fills: [] }])
  })
})
