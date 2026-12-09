import { describe, test, expect } from 'bun:test'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { ensureCycle, nextCycle } from '../src/domain/ib/cycles'
import { planView } from '../src/domain/ib/view'
import { A_DAY, A_NEXT, A_TICKER, NO_ASSUMED, assumedOf, assumedSetup, order } from './ib-assumed-fixture'
import { nyNow } from './ny-now-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const WED = '2026-12-09'
/** The $10,000 pool less the 10 shares bought at $30.00. */
const CASH_HOLDING = 1_000_000 - 30_000

/** Cycle 1 from 2026-12-01 holds 10 shares bought at $30.00 on its first day. */
async function holdingTen() {
  const s = await assumedSetup()
  await s.fill('buy', 10, 300_000n, '2026-12-01')
  const get = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
  const ensure = async (target: string) => ensureCycle(await get(), s.f.repos, target)
  return { ...s, get, ensure }
}

/** The orders sent on 12-07 sell the 10 shares and the day's close fills both: 7 at the limit of $34.00, 3 at the close of $34.50. */
async function assumedSellOut() {
  const s = await holdingTen()
  await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
  await s.close(A_DAY, 345_000n, 350_000n)
  return s
}

/** Orders of which a close of $30.50 with a high of $30.80 fills none. */
const QUIET_ORDERS = [
  order('buy', 'loc', 'main', 295_000n, 2), order('sell', 'loc', 'quarter', 331_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7),
]

describe('ensureCycle with assumed fills', () => {
  test('an assumed sell-out opens no cycle and is waiting', async () => {
    const s = await assumedSellOut()
    const r = await s.ensure(A_NEXT)
    expect(r.waiting).toBe(true)
    expect(r.cycle.seq).toBe(1)
    // 7 x 34.00 less a fee of 17c, 3 x 34.50 less a fee of 7c.
    expect(r.morning).toMatchObject({ kind: 'cycle-ended', date: A_NEXT, books: { shares: 0, cashCents: CASH_HOLDING + 23_800 - 17 + 10_350 - 7 } })
    expect(r.parts.cycles).toHaveLength(1)
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(await s.f.repos.ibCycleRepo.listForRun(s.runId)).toHaveLength(1)
    const plan = planView({ run: await s.get(), cycle: r.cycle, morning: r.morning, storedRef: null, date: A_NEXT, waiting: r.waiting, ...NO_ASSUMED })
    expect(plan).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended', orders: [] })

    // A later order day waits on the same morning.
    const later = await s.ensure(WED)
    expect(later.waiting).toBe(true)
    expect(later.morning).toMatchObject({ kind: 'cycle-ended', date: A_NEXT })
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('booking those fills opens the next cycle with the pool from the booked fills', async () => {
    const s = await assumedSellOut()
    const assumedCash = (await s.ensure(A_NEXT)).morning.books.cashCents
    // The broker filled both a little higher than assumed: 7 x 34.10 and 3 x 34.60, with fees of 17c and 8c.
    await s.fill('sell', 7, 341_000n, A_DAY, 'take-profit', 17)
    const lastId = await s.fill('sell', 3, 346_000n, A_DAY, 'quarter', 8)
    const bookedCash = CASH_HOLDING + 23_870 - 17 + 10_380 - 8
    expect(bookedCash).not.toBe(assumedCash)

    const first = s.f.ib.cycles[0]!
    const r = await s.ensure(A_NEXT)
    expect(r.waiting).toBe(false)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(r.cycle).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: lastId, poolCents: 1_000_000, surplusCents: 4_225 })
    expect(r.cycle).toMatchObject(nextCycle(await s.get(), first, bookedCash, A_NEXT, lastId)!)
    expect(r.cycle.poolCents + r.cycle.surplusCents).toBe(bookedCash)
    expect(r.morning).toMatchObject({ kind: 'first-buy', date: A_NEXT, books: { shares: 0, cashCents: 1_000_000 } })
  })

  test('a cycle sold out by booked fills, with only days where nothing is assumed filled, closes as before', async () => {
    const s = await holdingTen()
    await s.sent(THU, QUIET_ORDERS)
    await s.close(THU, 305_000n, 308_000n)
    const sellId = await s.fill('sell', 10, 320_000n, FRI)
    expect(assumedOf(await s.partsAt(A_NEXT))).toMatchObject({ days: [{ date: THU, flag: null, fills: [], open: false }], notCountedYet: null })

    const r = await s.ensure(A_NEXT)
    expect(r.waiting).toBe(false)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(r.cycle).toMatchObject({ seq: 2, startDate: A_DAY, openFillId: sellId, poolCents: 1_000_000, surplusCents: 2_000 })
    expect(r.morning).toMatchObject({ kind: 'first-buy', date: A_NEXT })
    // The day left behind belongs to the ended cycle and is no longer assumed.
    expect(assumedOf(r.parts)).toEqual({ days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false })
  })

  test('a flagged day before the end morning makes the cycle wait', async () => {
    const s = await holdingTen()
    await s.sent(THU, QUIET_ORDERS)
    const sellId = await s.fill('sell', 10, 320_000n, FRI)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([{ date: THU, flag: 'no-close', fills: [], open: true }])

    const held = await s.ensure(A_NEXT)
    expect(held.waiting).toBe(true)
    expect(held.cycle.seq).toBe(1)
    expect(held.morning).toMatchObject({ kind: 'cycle-ended', date: A_DAY })
    expect(s.f.ib.cycles).toHaveLength(1)

    // The close says that nothing was filled that day: the end rests on booked fills only.
    await s.close(THU, 305_000n, 308_000n)
    const r = await s.ensure(A_NEXT)
    expect(r.waiting).toBe(false)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(r.cycle).toMatchObject({ seq: 2, startDate: A_DAY, openFillId: sellId, poolCents: 1_000_000, surplusCents: 2_000 })
  })

  test('the not-counted-yet day before the end morning makes the cycle wait', async () => {
    const s = await holdingTen()
    const main = order('buy', 'loc', 'main', 295_000n, 2)
    const takeProfit = order('sell', 'limit', 'take-profit', 340_000n, 10)
    await s.sent(A_DAY, [main, takeProfit])
    // A take-profit fill does not settle its day: the buy sent with it is still open, and the close that decides it is not stored.
    const sellId = await s.fill('sell', 10, 340_000n, A_DAY, 'take-profit')
    expect(assumedOf(await s.partsAt(A_NEXT))).toEqual({
      days: [], notCountedYet: A_DAY, early: [], takeProfitBookedOn: false,
      closePending: {
        date: A_DAY, close: null, high: null, flag: null, rows: [], fills: [], open: false,
        book: [
          { order: main, outcome: 'uncertain', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false },
          { order: takeProfit, outcome: 'booked', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false },
        ],
      },
    })

    const held = await s.ensure(A_NEXT)
    expect(held.waiting).toBe(true)
    expect(held.cycle.seq).toBe(1)
    expect(held.morning).toMatchObject({ kind: 'cycle-ended', date: A_NEXT })
    expect(s.f.ib.cycles).toHaveLength(1)

    await s.close(A_DAY, 305_000n, 341_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([{ date: A_DAY, flag: null, fills: [], open: false }])
    const r = await s.ensure(A_NEXT)
    expect(r.waiting).toBe(false)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(r.cycle).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: sellId, poolCents: 1_000_000, surplusCents: 4_000 })
  })

  test('an assumed fill dated on or after the end morning does not make the cycle wait', async () => {
    const s = await holdingTen()
    const sellId = await s.fill('sell', 10, 320_000n, A_DAY)
    // Sent on the end morning itself, before the end was known, and logged for cycle 1; the close fills the buy.
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_NEXT, 310_200n)
    expect(assumedOf(await s.partsAt(WED)).days).toMatchObject([{ date: A_NEXT, flag: null, open: true, fills: [{ side: 'buy', shares: 12 }] }])

    const r = await s.ensure(WED)
    expect(r.waiting).toBe(false)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(r.cycle).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: sellId, poolCents: 1_000_000, surplusCents: 2_000 })
    expect(assumedOf(r.parts).days).toMatchObject([{ date: A_NEXT, flag: 'old-cycle', fills: [], open: true }])
    expect(r.morning).toMatchObject({ kind: 'first-buy', date: WED, books: { shares: 0, cashCents: 1_000_000 } })
  })
})

describe('ensureCycle with an assumed split and assumed fills together', () => {
  const now = nyNow(A_NEXT, '10:00')

  // The 10 shares become 20 by a 2-for-1 split assumed from 12-03; the orders sent on 12-07 sell the 20 at a close of $16.00.
  async function splitThenSellOut() {
    const s = await holdingTen()
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: THU, numerator: 2, denominator: 1 }, [])
    await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 155_000n, 20)])
    await s.close(A_DAY, 160_000n)
    const held = await s.ensure(A_NEXT)
    expect(held.waiting).toBe(true)
    expect(held.morning).toMatchObject({ kind: 'cycle-ended', date: A_NEXT, books: { shares: 0 } })
    expect(s.f.ib.cycles).toHaveLength(1)
    return s
  }

  test('answering the split alone leaves the cycle waiting on the assumed fills', async () => {
    const s = await splitThenSellOut()
    await addIbCorrection(await s.get(), { kind: 'split', effectiveOn: THU }, { repos: s.f.repos, now })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.ensure(A_NEXT)).waiting).toBe(true)

    const sellId = await s.fill('sell', 20, 160_000n, A_DAY)
    const r = await s.ensure(A_NEXT)
    expect(r.waiting).toBe(false)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(r.cycle).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: sellId, poolCents: 1_000_000, surplusCents: 2_000 })
  })

  test('booking the fills alone leaves the cycle waiting on the assumed split', async () => {
    const s = await splitThenSellOut()
    const sellId = await s.fill('sell', 20, 160_000n, A_DAY)
    expect((await s.ensure(A_NEXT)).waiting).toBe(true)
    expect(s.f.ib.cycles).toHaveLength(1)

    // The answer is written through the route's own path, which opens the next cycle at once.
    await addIbCorrection(await s.get(), { kind: 'split', effectiveOn: THU }, { repos: s.f.repos, now }, { acceptCycleEnd: true })
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: sellId, poolCents: 1_000_000, surplusCents: 2_000 })
  })
})
