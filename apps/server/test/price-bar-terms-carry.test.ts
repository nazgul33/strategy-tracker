import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { compareTerms, differs, MIN_DIFFERED, shifted, termsMoved } from '../src/market/price-bar-terms'

const DAYS: ISODate[] = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'] as ISODate[]
const dayOf = (key: number): ISODate => DAYS[Math.floor(key / 100) - 1]!

// `perDay[d]` is how many candles day d+1 has and how many of them come back at `fetched`, the rest at the stored 100_000n
const answer = (perDay: { n: number; moved: number; fetched?: bigint }[]) => {
  const stored = new Map<number, bigint>()
  const fetched = new Map<number, bigint>()
  perDay.forEach((d, i) => {
    for (let k = 0; k < d.n; k++) {
      const key = (i + 1) * 100 + k
      stored.set(key, 100_000n)
      fetched.set(key, k < d.moved ? (d.fetched ?? 50_000n) : 100_000n)
    }
  })
  return compareTerms(stored, fetched, dayOf)
}

describe('compareTerms carries by day', () => {
  test('189.2: a revision after the change no longer outvotes it', () => {
    const c = answer([{ n: 13, moved: 13 }, { n: 13, moved: 0 }, { n: 13, moved: 0 }, { n: 13, moved: 1, fetched: 80_000n }])
    expect(c).toMatchObject({ compared: 13, differed: 13, factorPpm: 500_000, through: DAYS[0] })
    expect(termsMoved(c)).toBe(true)
  })

  test('189.9: one corrected candle on the oldest day is a revision', () => {
    const c = answer([{ n: 1, moved: 1 }, { n: 13, moved: 0 }, { n: 13, moved: 0 }, { n: 13, moved: 0 }])
    expect(termsMoved(c)).toBe(false)
    expect(c).toMatchObject({ differed: 1, through: DAYS[0], compared: 1 })
  })

  test('two moved candles carry nothing, three do', () => {
    expect(MIN_DIFFERED).toBe(3)
    const two = answer([{ n: 3, moved: 2 }, { n: 13, moved: 0 }])
    expect(termsMoved(two)).toBe(false)
    const three = answer([{ n: 3, moved: 3 }, { n: 13, moved: 0 }])
    expect(termsMoved(three)).toBe(true)
    expect(three).toMatchObject({ compared: 3, differed: 3, through: DAYS[0] })
  })

  test('the newest carrying day is through', () => {
    const c = answer([{ n: 13, moved: 0 }, { n: 13, moved: 13 }, { n: 13, moved: 13 }, { n: 13, moved: 0 }])
    // day 2: 13 of 26 does not carry; day 3: 26 of 39 does; day 4 would be 26 of 52
    expect(c).toMatchObject({ compared: 39, differed: 26, through: DAYS[2] })
    expect(termsMoved(c)).toBe(true)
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

  test('when no carrying day mostly moved, the newest carrying day is through', () => {
    // day 1 is two of two moved but cannot carry (two is under MIN_DIFFERED); day 2 carries with day 1 (8 of 15) and 6 of its 13 moved
    const c = answer([{ n: 2, moved: 2 }, { n: 13, moved: 6 }, { n: 13, moved: 0 }, { n: 13, moved: 0 }])
    expect(c).toMatchObject({ through: DAYS[1], compared: 15, differed: 8 })
    expect(termsMoved(c)).toBe(true)
    // a day that carries and mostly moved is chosen over a later day that only moved a few
    const d = answer([{ n: 13, moved: 7 }, { n: 13, moved: 4 }, { n: 13, moved: 0 }, { n: 13, moved: 0 }])
    expect(d).toMatchObject({ through: DAYS[0], compared: 13, differed: 7 })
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

  test('the line is 1.1 either way', () => {
    const moved = (now: bigint) => termsMoved(compareTerms(new Map([[1, 100_000n], [2, 100_000n], [3, 100_000n]]), new Map([[1, now], [2, now], [3, now]]), () => DAYS[0]!))
    for (const now of [110_000n, 90_909n, 125_000n, 80_000n]) expect(moved(now)).toBe(true)
    for (const now of [109_999n, 90_910n, 100_000n]) expect(moved(now)).toBe(false)
    expect(shifted(100_000n, 110_000n)).toBe(true)
    expect(shifted(110_000n, 100_000n)).toBe(true)
    expect(shifted(100_000n, 109_999n)).toBe(false)
  })

  test('differs keeps 1.4', () => {
    expect(differs(100_000n, 140_000n)).toBe(true)
    expect(differs(100_000n, 125_000n)).toBe(false)
  })
})
