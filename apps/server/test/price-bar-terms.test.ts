import { describe, expect, test } from 'bun:test'
import { compareTerms as compare, termsMoved } from '../src/market/price-bar-terms'

const m = <K extends number | string>(...entries: [K, bigint][]) => new Map<K, bigint>(entries)
// every entry of these tests is dated the same day, so that the scope of the comparison is the whole of it (see price-bar-terms-scope.test.ts)
const compareTerms = <K extends number | string>(stored: Map<K, bigint>, fetched: Map<K, bigint>) => compare(stored, fetched, () => '2026-12-14')

describe('compareTerms', () => {
  test('nothing on both sides compares nothing and is not a change of terms', () => {
    const c = compareTerms(m(), m())
    expect(c).toEqual({ compared: 0, differed: 0, factorPpm: null, first: null, through: null })
    expect(termsMoved(c)).toBe(false)
    // entries on one side only are not compared either
    expect(compareTerms(m([1, 100_000n]), m([2, 50_000n])).compared).toBe(0)
  })

  test('one compared and differing is not moved, whatever the share: below MIN_DIFFERED; three of three is', () => {
    const c = compareTerms(m([1, 100_000n]), m([1, 50_000n]))
    expect(c).toMatchObject({ compared: 1, differed: 1 })
    expect(termsMoved(c)).toBe(false)
    const three = compareTerms(m([1, 100_000n], [2, 100_000n], [3, 100_000n]), m([1, 50_000n], [2, 50_000n], [3, 50_000n]))
    expect(three).toMatchObject({ compared: 3, differed: 3 })
    expect(termsMoved(three)).toBe(true)
  })

  test('exactly half differing is not moved, more than half is', () => {
    const keys = Array.from({ length: 12 }, (_, i) => i + 1)
    const stored = m(...keys.map((k): [number, bigint] => [k, 100_000n]))
    const fetchedWith = (moved: number) => m(...keys.map((k): [number, bigint] => [k, k <= moved ? 50_000n : 100_000n]))
    const half = compareTerms(stored, fetchedWith(6))
    expect(half).toMatchObject({ compared: 12, differed: 6 })
    expect(termsMoved(half)).toBe(false)
    const most = compareTerms(stored, fetchedWith(7))
    expect(most).toMatchObject({ compared: 12, differed: 7 })
    expect(termsMoved(most)).toBe(true)
  })

  test('the factor of 1.1 is the line, either way (the collector\'s own; differs keeps 1.4)', () => {
    const one = (fetched: bigint) => compareTerms(m([1, 100_000n]), m([1, fetched])).differed
    expect(one(110_000n)).toBe(1)
    expect(one(140_000n)).toBe(1)
    expect(one(109_000n)).toBe(0)
    expect(one(109_999n)).toBe(0)
    expect(one(90_909n)).toBe(1) // 100000 / 90909 = 1.10000
    expect(one(90_910n)).toBe(0) // 100000 / 90910 = 1.09999
    expect(one(100_000n)).toBe(0)
  })

  test('factorPpm is fetched over stored in millionths: half the price is 500000, a 1-for-100 reverse split 100000000', () => {
    const half = compareTerms(m([1, 1_000_000n], [2, 1_000_000n]), m([1, 500_000n], [2, 500_000n]))
    expect(half.factorPpm).toBe(500_000)
    const reverse = compareTerms(m([1, 1_000_000n]), m([1, 100_000_000n]))
    expect(reverse.factorPpm).toBe(100_000_000)
  })

  test('factorPpm is the median of the factors of the entries that differ; the lower middle one of an even count; the others do not count', () => {
    const stored = m([1, 100_000n], [2, 100_000n], [3, 100_000n], [4, 100_000n])
    const three = compareTerms(stored, m([1, 50_000n], [2, 30_000n], [3, 40_000n], [4, 101_000n]))
    expect(three).toMatchObject({ compared: 4, differed: 3, factorPpm: 400_000 })
    const even = compareTerms(stored, m([1, 50_000n], [2, 30_000n], [3, 100_000n], [4, 100_000n]))
    expect(even.factorPpm).toBe(300_000)
  })

  test('a stored value of 0 or less is not compared', () => {
    const c = compareTerms(m([1, 0n], [2, -5n], [3, 100_000n]), m([1, 50_000n], [2, 50_000n], [3, 100_000n]))
    expect(c).toEqual({ compared: 1, differed: 0, factorPpm: null, first: null, through: null })
  })

  test('first is the differing entry with the smallest key, whatever the order of the maps', () => {
    const c = compareTerms(m([30, 100_000n], [10, 100_000n], [20, 100_000n]), m([20, 50_000n], [30, 50_000n], [10, 100_000n]))
    expect(c.first).toEqual({ key: 20, stored: 100_000n, fetched: 50_000n })
    const byDate = compareTerms(m(['2026-12-15', 100_000n], ['2026-12-14', 100_000n]), m(['2026-12-15', 50_000n], ['2026-12-14', 50_000n]))
    expect(byDate.first).toEqual({ key: '2026-12-14', stored: 100_000n, fetched: 50_000n })
  })
})
