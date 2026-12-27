import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { compareTerms, differs, MIN_DIFFERED, termsMoved } from '../src/market/price-bar-terms'

const DAYS: ISODate[] = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'] as ISODate[]
const dayOf = (key: number): ISODate => DAYS[Math.floor(key / 100) - 1]!
const m = <K extends number | string>(...entries: [K, bigint][]) => new Map<K, bigint>(entries)
// every entry dated the same day, so that the scope of the comparison is the whole of it
const oneDay = <K extends number | string>(stored: Map<K, bigint>, fetched: Map<K, bigint>) => compareTerms(stored, fetched, () => '2026-12-14')

// `[candles, moved]` of day d+1: the first `moved` come back at half the stored 100_000n, the rest as stored
const answer = (perDay: [number, number][]) => {
  const stored = new Map<number, bigint>()
  const fetched = new Map<number, bigint>()
  perDay.forEach(([n, moved], i) => {
    for (let k = 0; k < n; k++) {
      const key = (i + 1) * 100 + k
      stored.set(key, 100_000n)
      fetched.set(key, k < moved ? 50_000n : 100_000n)
    }
  })
  return compareTerms(stored, fetched, dayOf)
}

describe('compareTerms carries by day', () => {
  // a day carries when most of the candles dated up to it moved, three at least; `through` indexes DAYS
  test.each<{ why: string; days: [number, number][]; compared: number; differed: number; through: number | null; moved: boolean }>([
    { why: '189.2: a revision after the change no longer outvotes it', days: [[13, 13], [13, 0], [13, 0], [13, 1]], compared: 13, differed: 13, through: 0, moved: true },
    { why: '189.9: one corrected candle on the oldest day is a revision', days: [[1, 1], [13, 0], [13, 0], [13, 0]], compared: 1, differed: 1, through: 0, moved: false },
    { why: 'one of one is under MIN_DIFFERED, whatever the share', days: [[1, 1]], compared: 1, differed: 1, through: 0, moved: false },
    { why: 'two moved candles carry nothing', days: [[3, 2], [13, 0]], compared: 3, differed: 2, through: 0, moved: false },
    { why: 'three do', days: [[3, 3], [13, 0]], compared: 3, differed: 3, through: 0, moved: true },
    // day 2: 13 of 26 does not carry; day 3: 26 of 39 does; day 4 would be 26 of 52
    { why: 'the newest carrying day is through', days: [[13, 0], [13, 13], [13, 13], [13, 0]], compared: 39, differed: 26, through: 2, moved: true },
    { why: 'the unmoved days after the newest difference are not counted', days: [[13, 13], [13, 13], [13, 0], [13, 0]], compared: 26, differed: 26, through: 1, moved: true },
    { why: 'one differing candle on the middle day of five', days: [[13, 0], [13, 0], [13, 1], [13, 0], [13, 0]], compared: 39, differed: 1, through: 2, moved: false },
    { why: 'the newest differing candle sets the scope', days: [[13, 0], [13, 9], [13, 0], [13, 1], [13, 0]], compared: 52, differed: 10, through: 3, moved: false },
    // day 1 is two of two moved but cannot carry; day 2 carries with day 1 (8 of 15) and 6 of its 13 moved
    { why: 'when no carrying day mostly moved, the newest carrying day is through', days: [[2, 2], [13, 6], [13, 0], [13, 0]], compared: 15, differed: 8, through: 1, moved: true },
    { why: 'a day that carries and mostly moved is chosen over a later day that only moved a few', days: [[13, 7], [13, 4], [13, 0], [13, 0]], compared: 13, differed: 7, through: 0, moved: true },
    { why: 'nothing differing: all are compared and through is null', days: [[13, 0], [13, 0], [13, 0], [13, 0], [13, 0]], compared: 65, differed: 0, through: null, moved: false },
  ])('$why', ({ days, compared, differed, through, moved }) => {
    const c = answer(days)
    expect(c).toMatchObject({ compared, differed, through: through === null ? null : DAYS[through], factorPpm: differed === 0 ? null : 500_000 })
    if (differed === 0) expect(c.first).toBeNull()
    expect(termsMoved(c)).toBe(moved)
  })

  test('a revised candle after the change does not pull through past it (the figures come from the newest carrying day that mostly moved)', () => {
    const iso = (i: number): ISODate => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10) as ISODate
    const stored = new Map<number, bigint>()
    const fetched = new Map<number, bigint>()
    for (let d = 1; d <= 62; d++) {
      for (let k = 0; k < 13; k++) {
        stored.set(d * 100 + k, 100_000n)
        fetched.set(d * 100 + k, d <= 59 ? 50_000n : d === 61 && k === 0 ? 112_000n : 100_000n)
      }
    }
    const c = compareTerms(stored, fetched, (key) => iso(Math.floor(key / 100)))
    // day 61 carries (768 of 793) but only one of its 13 candles moved; day 59 is the newest day whose own candles mostly moved
    expect(c).toMatchObject({ through: iso(59), compared: 59 * 13, differed: 59 * 13, factorPpm: 500_000 })
    expect(c.first).toEqual({ key: 100, stored: 100_000n, fetched: 50_000n })
    expect(termsMoved(c)).toBe(true)
  })

  test('the factor is the median of the moved candles dated up to the chosen day only, and first is the smallest key of them', () => {
    const stored = new Map<number, bigint>()
    const fetched = new Map<number, bigint>()
    // [candles, factor of the first `moved` ones in thousandths]: day 1 five at 0.5, day 2 five at 0.4, day 3 three at 1.5 of ten
    const plan: [number, number, bigint][] = [[5, 5, 500n], [5, 5, 400n], [10, 3, 1500n], [10, 0, 1000n]]
    plan.forEach(([n, moved, factor], i) => {
      for (let k = 0; k < n; k++) {
        stored.set((i + 1) * 100 + k, 100_000n)
        fetched.set((i + 1) * 100 + k, k < moved ? factor * 100n : 100_000n)
      }
    })
    const c = compareTerms(stored, fetched, dayOf)
    // day 3 carries (13 of 20) but only 3 of its 10 candles moved, so day 2 is through; the median of the ten up to it is 0.4
    // (all thirteen would give 0.5)
    expect(c).toMatchObject({ through: DAYS[1], compared: 10, differed: 10, factorPpm: 400_000 })
    expect(c.first).toEqual({ key: 100, stored: 100_000n, fetched: 50_000n })
  })
})

describe('compareTerms, what is compared and what moved', () => {
  test('entries on one side only, or stored at 0 or less, are not compared', () => {
    const none = oneDay(m(), m())
    expect(none).toEqual({ compared: 0, differed: 0, factorPpm: null, first: null, through: null })
    expect(termsMoved(none)).toBe(false)
    expect(oneDay(m([1, 100_000n]), m([2, 50_000n])).compared).toBe(0)
    const c = oneDay(m([1, 0n], [2, -5n], [3, 100_000n]), m([1, 50_000n], [2, 50_000n], [3, 100_000n]))
    expect(c).toEqual({ compared: 1, differed: 0, factorPpm: null, first: null, through: null })
  })

  test('exactly half differing is not moved, more than half is', () => {
    const half = answer([[12, 6]])
    expect(half).toMatchObject({ compared: 12, differed: 6 })
    expect(termsMoved(half)).toBe(false)
    const most = answer([[12, 7]])
    expect(most).toMatchObject({ compared: 12, differed: 7 })
    expect(termsMoved(most)).toBe(true)
  })

  test('the factor of 1.1 is the line, either way (the collector\'s own; differs keeps 1.4)', () => {
    const one = (fetched: bigint) => oneDay(m([1, 100_000n]), m([1, fetched])).differed
    expect(one(110_000n)).toBe(1)
    expect(one(140_000n)).toBe(1)
    expect(one(109_000n)).toBe(0)
    expect(one(109_999n)).toBe(0)
    expect(one(90_909n)).toBe(1) // 100000 / 90909 = 1.10000
    expect(one(90_910n)).toBe(0) // 100000 / 90910 = 1.09999
    expect(one(100_000n)).toBe(0)
    expect(differs(100_000n, 140_000n)).toBe(true)
    expect(differs(100_000n, 125_000n)).toBe(false)
    expect(MIN_DIFFERED).toBe(3)
  })

  test('factorPpm is fetched over stored in millionths, the median of the entries that differ (the lower middle one of an even count)', () => {
    expect(oneDay(m([1, 1_000_000n], [2, 1_000_000n]), m([1, 500_000n], [2, 500_000n])).factorPpm).toBe(500_000)
    // a 1-for-100 reverse split
    expect(oneDay(m([1, 1_000_000n]), m([1, 100_000_000n])).factorPpm).toBe(100_000_000)
    const stored = m([1, 100_000n], [2, 100_000n], [3, 100_000n], [4, 100_000n])
    const three = oneDay(stored, m([1, 50_000n], [2, 30_000n], [3, 40_000n], [4, 101_000n]))
    expect(three).toMatchObject({ compared: 4, differed: 3, factorPpm: 400_000 })
    expect(oneDay(stored, m([1, 50_000n], [2, 30_000n], [3, 100_000n], [4, 100_000n])).factorPpm).toBe(300_000)
  })

  test('first is the differing entry with the smallest key, whatever the order of the maps', () => {
    const c = oneDay(m([30, 100_000n], [10, 100_000n], [20, 100_000n]), m([20, 50_000n], [30, 50_000n], [10, 100_000n]))
    expect(c.first).toEqual({ key: 20, stored: 100_000n, fetched: 50_000n })
    const byDate = oneDay(m(['2026-12-15', 100_000n], ['2026-12-14', 100_000n]), m(['2026-12-15', 50_000n], ['2026-12-14', 50_000n]))
    expect(byDate.first).toEqual({ key: '2026-12-14', stored: 100_000n, fetched: 50_000n })
  })
})
