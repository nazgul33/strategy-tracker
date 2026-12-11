import { describe, expect, test } from 'bun:test'
import { averageAfterSplit, splitFigures, splitFiguresAtNewPrice } from '../src/split-figures'

describe('splitFigures', () => {
  test('50 shares at 7 : 10 give 35 and no cash', () => {
    expect(splitFigures({ sharesBefore: 50, after: 7, before: 10, closeOld: 100_000n })).toEqual({ sharesAfter: 35, cashInLieuCents: 0 })
  })
  test('51 shares at 7 : 10 give 35 and the cash of 0.7 share at 14.2857', () => {
    // 51 * 7 = 357 = 35 * 10 + 7; price 10.0000 old = 14.2857 new; 0.7 * 14.2857 = 10.00 (half up of 999.999 cents)
    const r = splitFigures({ sharesBefore: 51, after: 7, before: 10, closeOld: 100_000n })
    expect(r).toEqual({ sharesAfter: 35, cashInLieuCents: 1000 })
  })
  test('the same figures splitPrefill gives for the same input', () => {
    expect(splitFigures({ sharesBefore: 7, after: 3, before: 2, closeOld: 1_500_000n })).toEqual({ sharesAfter: 10, cashInLieuCents: 5000 })
    expect(splitFigures({ sharesBefore: 45, after: 1, before: 10, closeOld: 50_000n })).toEqual({ sharesAfter: 4, cashInLieuCents: 2500 })
  })
  test('2 : 1 with 3 shares gives 6', () => {
    expect(splitFigures({ sharesBefore: 3, after: 2, before: 1, closeOld: 100_000n })).toEqual({ sharesAfter: 6, cashInLieuCents: 0 })
  })
  test('no close gives no cash', () => {
    expect(splitFigures({ sharesBefore: 51, after: 7, before: 10, closeOld: null })).toEqual({ sharesAfter: 35, cashInLieuCents: 0 })
  })
})

describe('splitFiguresAtNewPrice', () => {
  test('a price in the new terms is used as it is', () => {
    expect(splitFiguresAtNewPrice({ sharesBefore: 7, after: 3, before: 2, priceNew: 1_000_000n })).toEqual({ sharesAfter: 10, cashInLieuCents: 5000 })
    expect(splitFiguresAtNewPrice({ sharesBefore: 7, after: 3, before: 2, priceNew: null })).toEqual({ sharesAfter: 10, cashInLieuCents: 0 })
  })
})

describe('averageAfterSplit', () => {
  test('10.0000 at 7 : 10 is 14.2857', () => {
    expect(averageAfterSplit(100_000n, 7, 10)).toBe(142_857n)
  })
  test('rounds half up', () => {
    expect(averageAfterSplit(5n, 1, 2)).toBe(10n)
    expect(averageAfterSplit(3n, 2, 1)).toBe(2n)
    expect(averageAfterSplit(1n, 2, 1)).toBe(1n)
  })
})
