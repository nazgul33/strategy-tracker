import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { compareTerms, termsMoved } from '../src/market/price-bar-terms'
import { candle } from './price-bar-fixture'

// A change of terms moves every entry before one day: the entries dated after the newest one that differs are no evidence.
const DAYS: ISODate[] = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16']
const WHOLE = 200_000n
const HALF = 100_000n
const startOf = (day: ISODate, i: number) => candle(day, i).startAt
const dayOf = new Map(DAYS.flatMap((d) => Array.from({ length: 13 }, (_, i) => [startOf(d, i), d] as const)))
const key = (n: number) => dayOf.get(n)!
// 13 candles a day on each of the first `n` days
const stored = (n = 5) => new Map(DAYS.slice(0, n).flatMap((d) => Array.from({ length: 13 }, (_, i) => [startOf(d, i), WHOLE] as const)))
const fetchedAs = (differ: (day: ISODate, i: number) => boolean, n = 5) =>
  new Map(DAYS.slice(0, n).flatMap((d) => Array.from({ length: 13 }, (_, i) => [startOf(d, i), differ(d, i) ? HALF : WHOLE] as const)))

describe('compareTerms, the days after the newest difference are not counted', () => {
  test('52 compared, the 26 older ones differ: compared 26, differed 26, through the second day, moved', () => {
    const c = compareTerms(stored(4), fetchedAs((d) => d <= '2026-12-11', 4), key)
    expect(c).toMatchObject({ compared: 26, differed: 26, factorPpm: 500_000, through: '2026-12-11' })
    expect(termsMoved(c)).toBe(true)
  })

  test('one differing candle on the middle day of five days of 13: the candles of that day and the days before, not moved', () => {
    const c = compareTerms(stored(), fetchedAs((d, i) => d === '2026-12-14' && i === 5), key)
    expect(c).toMatchObject({ compared: 39, differed: 1, through: '2026-12-14' })
    expect(c.first).toEqual({ key: startOf('2026-12-14', 5), stored: WHOLE, fetched: HALF })
    expect(termsMoved(c)).toBe(false)
  })

  test('the newest differing candle sets the scope, whatever the order of the maps', () => {
    const differ = (d: ISODate, i: number) => (d === '2026-12-11' && i < 9) || (d === '2026-12-15' && i === 0)
    const c = compareTerms(stored(), fetchedAs(differ), key)
    expect(c).toMatchObject({ compared: 4 * 13, differed: 10, through: '2026-12-15' })
    expect(termsMoved(c)).toBe(false)
  })

  test('nothing differing: compared is all of them and through is null', () => {
    const c = compareTerms(stored(), fetchedAs(() => false), key)
    expect(c).toEqual({ compared: 65, differed: 0, factorPpm: null, first: null, through: null })
    expect(termsMoved(c)).toBe(false)
  })

  test('the daily form: days are the keys', () => {
    const closes = (...v: bigint[]) => new Map(DAYS.map((d, i) => [d, v[i]!] as [ISODate, bigint]))
    // three days differ, not two: fewer than MIN_DIFFERED moved entries are revisions, whatever the share
    const c = compareTerms(closes(WHOLE, WHOLE, WHOLE, WHOLE, WHOLE), closes(HALF, HALF, HALF, WHOLE, WHOLE), (d) => d)
    expect(c).toMatchObject({ compared: 3, differed: 3, through: '2026-12-14' })
    expect(c.first).toEqual({ key: '2026-12-10', stored: WHOLE, fetched: HALF })
    expect(termsMoved(c)).toBe(true)
    const newest = compareTerms(closes(WHOLE, WHOLE, WHOLE, WHOLE, WHOLE), closes(WHOLE, WHOLE, WHOLE, WHOLE, HALF), (d) => d)
    expect(newest).toMatchObject({ compared: 5, differed: 1, through: '2026-12-16' })
    expect(termsMoved(newest)).toBe(false)
  })
})
