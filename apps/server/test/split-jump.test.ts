import { describe, expect, test } from 'bun:test'
import type { PriceSplitRow } from '../src/domain/repo-types'
import { jumpOn } from '../src/domain/split-jump'

const TODAY = '2027-02-10'
const PREV = '2027-02-09'
const PREV2 = '2027-02-08'
const AT = Date.parse('2027-02-10T09:31:00Z') / 1000

const closes = (two: bigint, one: bigint) => [{ tradeDate: PREV2, close: two }, { tradeDate: PREV, close: one }]
const price = (p: bigint) => ({ price: p, pricedAt: AT })
const split = (effectiveOn: string, source: PriceSplitRow['source']): PriceSplitRow =>
  ({ ticker: 'TQQQ', effectiveOn, numerator: 2, denominator: 1, source, recordedAt: `${effectiveOn} 09:00:00` })
/** The jump found today between a close of 100.00 yesterday and the price `p`. */
const today = (p: bigint) => jumpOn({ today: TODAY, closes: closes(1_000_000n, 1_000_000n), price: price(p), splits: [] })
const ratioOf = (p: bigint) => {
  const j = today(p)
  return j && [j.seen.ratioNum, j.seen.ratioDen]
}

describe('jumpOn', () => {
  test('finds today\'s price against the last close, dated today', () => {
    const j = jumpOn({ today: TODAY, closes: closes(1_200_000n, 1_201_000n), price: price(604_000n), splits: [] })
    expect(j).toEqual({ effectiveOn: TODAY, seen: { before: 1_201_000n, beforeOn: PREV, after: 604_000n, afterOn: TODAY, afterAt: AT, ratioNum: 2, ratioDen: 1 } })
  })

  test('finds two closes, dated the second one, and answers it before today\'s', () => {
    const found = { effectiveOn: PREV, seen: { before: 1_200_000n, beforeOn: PREV2, after: 600_000n, afterOn: PREV, afterAt: null, ratioNum: 2, ratioDen: 1 } }
    expect(jumpOn({ today: TODAY, closes: closes(1_200_000n, 600_000n), price: price(600_000n), splits: [] })).toEqual(found)
    // a second jump today does not hide the older one
    expect(jumpOn({ today: TODAY, closes: closes(1_200_000n, 600_000n), price: price(300_000n), splits: [] })).toEqual(found)
  })

  test('a fall of 42.5% and one of 57.5% fit 2 for 1, 42.4% and 57.6% do not', () => {
    expect([ratioOf(575_000n), ratioOf(425_000n)]).toEqual([[2, 1], [2, 1]])
    expect([ratioOf(576_000n), ratioOf(424_000n)]).toEqual([null, null])
  })

  test('a fall of 61.7% fits a larger ratio, a rise of 1.7 times fits 1 for 2', () => {
    expect(ratioOf(383_000n)).toEqual([3, 1])
    expect(ratioOf(1_700_000n)).toEqual([1, 2])
    expect(ratioOf(1_699_000n)).toBeNull()
  })

  test('where several ratios fit, the smallest is taken', () => {
    // 15.5% of the close fits both 6 and 7 for 1
    expect(ratioOf(155_000n)).toEqual([6, 1])
  })

  test('a rise to 2.3 times the close still fits 1 for 2, above it nothing does', () => {
    expect(ratioOf(2_300_000n)).toEqual([1, 2])
    expect(ratioOf(2_301_000n)).toBeNull()
  })

  test('a 3 for 2 split is no jump', () => {
    expect(today(667_000n)).toBeNull()
  })

  test('a recorded split is not found again', () => {
    // an owner's split leaves the stored closes as traded
    expect(jumpOn({ today: TODAY, closes: closes(1_200_000n, 1_201_000n), price: price(604_000n), splits: [split(TODAY, 'owner')] })).toBeNull()
    expect(jumpOn({ today: TODAY, closes: closes(1_200_000n, 600_000n), price: price(600_000n), splits: [split(PREV, 'owner')] })).toBeNull()
    // a provider's split comes with the stored closes already in its terms
    expect(jumpOn({ today: TODAY, closes: closes(600_000n, 600_500n), price: price(604_000n), splits: [split(TODAY, 'provider')] })).toBeNull()
  })

  test('a missing close or price makes no comparison', () => {
    const both = closes(1_200_000n, 600_000n)
    const at = (rows: typeof both, p: ReturnType<typeof price> | null) => jumpOn({ today: TODAY, closes: rows, price: p, splits: [] })?.effectiveOn ?? null
    // the day before the last close is missing: today's comparison alone
    expect(at([both[1]!], price(300_000n))).toBe(TODAY)
    expect(at([both[1]!], price(600_000n))).toBeNull()
    // the last close is missing: neither comparison
    expect(at([both[0]!], price(300_000n))).toBeNull()
    // no price of today: the two closes alone
    expect(at(both, null)).toBe(PREV)
    expect(at([both[1]!], null)).toBeNull()
  })

  test('a Monday compares with the Friday before', () => {
    const rows = [{ tradeDate: '2027-02-04', close: 1_200_000n }, { tradeDate: '2027-02-05', close: 1_200_000n }]
    const j = jumpOn({ today: '2027-02-08', closes: rows, price: price(600_000n), splits: [] })
    expect(j).toMatchObject({ effectiveOn: '2027-02-08', seen: { beforeOn: '2027-02-05', afterOn: '2027-02-08' } })
  })

  test('a Tuesday compares the Monday close with the Friday one', () => {
    const rows = [{ tradeDate: '2027-02-05', close: 1_200_000n }, { tradeDate: '2027-02-08', close: 600_000n }]
    const j = jumpOn({ today: '2027-02-09', closes: rows, price: null, splits: [] })
    expect(j).toMatchObject({ effectiveOn: '2027-02-08', seen: { beforeOn: '2027-02-05', afterOn: '2027-02-08' } })
  })
})
