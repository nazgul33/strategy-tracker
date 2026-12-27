import { describe, expect, test } from 'bun:test'
import { averageAfterSplit, splitFigures, splitFiguresAtNewPrice } from '../src/split-figures'

describe('splitFigures', () => {
  test('whole shares, and the fraction paid in cash at the close in the new terms; no close gives no cash', () => {
    const cases = [
      [{ sharesBefore: 50, after: 7, before: 10, closeOld: 100_000n }, { sharesAfter: 35, cashInLieuCents: 0 }],
      // 51 * 7 = 357 = 35 * 10 + 7; price 10.0000 old = 14.2857 new; 0.7 * 14.2857 = 10.00 (half up of 999.999 cents)
      [{ sharesBefore: 51, after: 7, before: 10, closeOld: 100_000n }, { sharesAfter: 35, cashInLieuCents: 1000 }],
      [{ sharesBefore: 3, after: 2, before: 1, closeOld: 100_000n }, { sharesAfter: 6, cashInLieuCents: 0 }],
      [{ sharesBefore: 51, after: 7, before: 10, closeOld: null }, { sharesAfter: 35, cashInLieuCents: 0 }],
    ] as const
    expect(cases.map(([input]) => [input, splitFigures(input)])).toEqual(cases.map((c) => [...c]))
  })
})

describe('splitFiguresAtNewPrice', () => {
  test('a price in the new terms is used as it is', () => {
    expect(splitFiguresAtNewPrice({ sharesBefore: 7, after: 3, before: 2, priceNew: 1_000_000n })).toEqual({ sharesAfter: 10, cashInLieuCents: 5000 })
    expect(splitFiguresAtNewPrice({ sharesBefore: 7, after: 3, before: 2, priceNew: null })).toEqual({ sharesAfter: 10, cashInLieuCents: 0 })
  })
})

describe('averageAfterSplit', () => {
  test('10.0000 at 7 : 10 is 14.2857; halves round up', () => {
    expect(averageAfterSplit(100_000n, 7, 10)).toBe(142_857n)
    expect(averageAfterSplit(5n, 1, 2)).toBe(10n)
    expect(averageAfterSplit(3n, 2, 1)).toBe(2n)
    expect(averageAfterSplit(1n, 2, 1)).toBe(1n)
  })
})
