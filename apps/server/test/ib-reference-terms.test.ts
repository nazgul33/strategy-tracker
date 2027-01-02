import { describe, expect, test } from 'bun:test'
import { dropOldTermsPrice } from '../src/domain/reference-price'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, seedCloses, seedRef } from './ib-day-fixture'

const CLOSE = 1_000_000n

/** A stored close of 100.0000 on the trading day before, and a split of `numerator` for `denominator` recorded for today. */
async function world(numerator: number, denominator: number, o: { source?: 'provider' | 'owner'; close?: boolean; day?: string } = {}) {
  const f = makeFakes()
  if (o.close !== false) await seedCloses(f, 'TQQQ', [[IB_PREV, CLOSE]])
  const split = { ticker: 'TQQQ', effectiveOn: o.day ?? IB_TODAY, numerator, denominator }
  // the provider's record puts the stored close into its terms; the owner's leaves it, and it is read through the split
  if (o.source === 'owner') await f.repos.priceSplitRepo.recordOwner(split)
  else await f.repos.priceSplitRepo.recordGroup('TQQQ', [split], [], '2026-12-01')
  /** What is left of today's price of `price` after the drop. */
  const left = async (price: bigint) => {
    await f.repos.ibRefPriceRepo.remove('TQQQ', IB_TODAY)
    await seedRef(f, IB_TODAY, price)
    await dropOldTermsPrice(f.repos, 'tqqq', IB_TODAY)
    return (await f.repos.ibRefPriceRepo.get('TQQQ', IB_TODAY))?.price ?? null
  }
  return { f, left }
}

// The close read in the new terms is c; the middle of c and c times the ratio parts old from new. Each pair is the last price that is
// kept and the first that is not.
const EDGES: [string, number, number, bigint, bigint][] = [
  // the provider's 4-for-1: c is 25.0000, the middle 50.0000
  ['4-for-1', 4, 1, 500_000n, 500_001n],
  // c is 50.0000, the middle 70.7106...
  ['2-for-1', 2, 1, 707_106n, 707_107n],
  // c is 66.6667, the middle 81.6496...
  ['3-for-2', 3, 2, 816_496n, 816_497n],
  // c is 400.0000, the middle 200.0000
  ['1-for-4', 1, 4, 2_000_000n, 1_999_999n],
  // c is 1000.0000, the middle 316.2277...
  ['1-for-10', 1, 10, 3_162_278n, 3_162_277n],
]

describe('a price in the terms from before a split of the day', () => {
  test.each(EDGES)('%s: dropped past the middle only', async (_name, numerator, denominator, last, first) => {
    const s = await world(numerator, denominator)
    expect([await s.left(last), await s.left(first)]).toEqual([last, null])
  })

  test('an owner\'s split leaves the stored close, which is read through it', async () => {
    const s = await world(2, 1, { source: 'owner' })
    expect([await s.left(707_106n), await s.left(707_107n)]).toEqual([707_106n, null])
  })

  test('with no close of the trading day before nothing is dropped', async () => {
    const s = await world(2, 1, { close: false })
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', CLOSE]])
    expect(await s.left(CLOSE)).toBe(CLOSE)
  })

  test('a split of another day drops nothing', async () => {
    const s = await world(2, 1, { day: IB_PREV, source: 'owner' })
    expect(await s.left(CLOSE)).toBe(CLOSE)
  })
})
