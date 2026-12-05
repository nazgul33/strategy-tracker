import { describe, expect, it } from 'bun:test'
import { roundDiv } from '@st/core/money'
import { A_DAY, A_NEXT, A_TICKER, assumedOf, assumedRun, order } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

const SPLIT_DAY = '2026-12-09'
const TRADED = 521_000n
const TAKE_PROFIT = [order('sell', 'limit', 'take-profit', TRADED, 75)]

/** 100 shares, Monday's orders (a take-profit of 75 at the traded $52.10) sent at 04:30, and the stored figures as `adjust` leaves them. */
async function setup(adjust: (traded: bigint) => bigint) {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 500_000n, '2026-12-01')
  await k.close(A_DAY, adjust(500_000n), adjust(515_000n))
  await k.sentAt(A_DAY, '04:30', TAKE_PROFIT)
  return { f, runId, ...k }
}
type Setup = Awaited<ReturnType<typeof setup>>
const takeProfitOf = async (s: Setup) => assumedOf(await s.partsAt(A_NEXT)).days[0]!.rows[0]!

// What `adjustBarsBefore` does to a price for a n-for-d split: price * d / n, half up.
const adjusted = (n: bigint, d: bigint) => (traded: bigint) => roundDiv(traded * d, n)

describe('a candle before a split recorded later is read in the day\'s share basis', () => {
  it('a provider\'s 2-for-1: 26.05 stored for a traded 52.10 reaches 52.10', async () => {
    const s = await setup(adjusted(2n, 1n))
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 }, [], null)
    s.candle(A_DAY, '17:30', 'post', 260_500n)
    expect(await takeProfitOf(s)).toMatchObject({
      outcome: 'filled', fillPrice: TRADED, place: 'after-close', seen: { by: 'candle', startAt: nyAt(A_DAY, '17:30'), session: 'post' },
    })
  })

  it('one myriadth under the traded price is not reaching it', async () => {
    const s = await setup(adjusted(2n, 1n))
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 }, [], null)
    s.candle(A_DAY, '10:00', 'regular', 260_499n)
    expect(await takeProfitOf(s)).toMatchObject({ outcome: 'uncertain', place: null, seen: null })
  })

  it('a run that denies the split reads the candle the same way: the stored figures are halved whatever the run says', async () => {
    const s = await setup(adjusted(2n, 1n))
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 }, [], null)
    await s.f.repos.ibCorrectionRepo.insert({
      runId: s.runId, kind: 'none', effectiveOn: SPLIT_DAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null,
    })
    s.candle(A_DAY, '10:00', 'regular', 260_500n)
    expect(await takeProfitOf(s)).toMatchObject({ outcome: 'filled', fillPrice: TRADED, place: 'before-close' })
  })

  it('a 3-for-2: a traded 52.10 stored as 34.7333 reads back as 52.1000', async () => {
    const stored = adjusted(3n, 2n)(TRADED)
    expect(stored).toBe(347_333n)
    const s = await setup(adjusted(3n, 2n))
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 3, denominator: 2 }, [], null)
    s.candle(A_DAY, '10:00', 'regular', stored)
    expect(await takeProfitOf(s)).toMatchObject({ outcome: 'filled', fillPrice: TRADED, place: 'before-close' })
  })

  it('an owner\'s split after the day changes no stored figure: the candle is as traded', async () => {
    const s = await setup((traded) => traded)
    expect(await s.f.repos.priceSplitRepo.recordOwner({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 })).toEqual({ recorded: true, correctionId: null })
    s.candle(A_DAY, '10:00', 'regular', TRADED)
    expect(await takeProfitOf(s)).toMatchObject({ outcome: 'filled', fillPrice: TRADED, place: 'before-close' })
  })

  it('a provider\'s split dated on the day itself leaves its candles as stored', async () => {
    const s = await setup((traded) => traded)
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: A_DAY, numerator: 2, denominator: 1 }, [], null)
    s.candle(A_DAY, '10:00', 'regular', TRADED)
    expect(await takeProfitOf(s)).toMatchObject({ outcome: 'filled', fillPrice: TRADED })
  })
})
