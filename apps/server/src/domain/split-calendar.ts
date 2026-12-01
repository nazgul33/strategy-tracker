import { isTradingDay, nextTradingDay, prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { PriceSplitRow, SplitCalendarRow } from './repo-types'

// The rules every user of the split calendar shares. The calendar never records a split: an entry is *recorded* when a provider's
// row is near its day and *answered* when a row of either source is.

/** An entry the list stopped showing: it has been missing from two reads in a row. */
export const isGone = (r: Pick<SplitCalendarRow, 'missed'>): boolean => r.missed >= 2

/** An entry every rule looks at: not gone and not dismissed. */
export const isOpen = (r: SplitCalendarRow): boolean => !isGone(r) && r.dismissedAt === null

// A day that is not a trading day counts as the next trading day on or after it, so two days of one weekend are 0 apart and a
// Saturday is 0 from the Monday after it.
const onOrAfter = (d: ISODate): ISODate => (isTradingDay(d) ? d : nextTradingDay(d))

/** The number of trading days from a to b (0 for the same day, negative when b is before a); a day that is not a trading day counts as the next one. */
export function tradingDaysBetween(a: ISODate, b: ISODate): number {
  let from = onOrAfter(a)
  const to = onOrAfter(b)
  if (from === to) return 0
  const sign = from < to ? 1 : -1
  let n = 0
  while (from !== to) {
    from = sign === 1 ? nextTradingDay(from) : prevTradingDay(from)
    n += sign
  }
  return n
}

/** The trading day n trading days after `day` (before it for a negative n); from a day that is not a trading day the first step lands on the next (previous) trading day. */
export function addTradingDays(day: ISODate, n: number): ISODate {
  let d = day
  for (let i = 0; i < Math.abs(n); i++) d = n > 0 ? nextTradingDay(d) : prevTradingDay(d)
  return d
}

// Three trading days span at most a long weekend with a holiday on each side of it, and a day that is not a trading day moves to
// the next one: days more than this many calendar days apart cannot be near, and are not walked.
export const MAX_CALENDAR_GAP = 10
const DAY_MS = 86_400_000
const farApart = (a: ISODate, b: ISODate): boolean => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) > MAX_CALENDAR_GAP * DAY_MS

/** Within three trading days of each other, either way. */
export const near = (a: ISODate, b: ISODate): boolean => !farApart(a, b) && Math.abs(tradingDaysBetween(a, b)) <= 3

// the nearest of the rows that are near the entry's day; the earlier one on a tie
function nearest(entry: Pick<SplitCalendarRow, 'effectiveOn'>, splits: readonly PriceSplitRow[]): PriceSplitRow | null {
  let best: PriceSplitRow | null = null
  let bestGap = Infinity
  for (const r of splits) {
    if (farApart(entry.effectiveOn, r.effectiveOn)) continue
    const gap = Math.abs(tradingDaysBetween(entry.effectiveOn, r.effectiveOn))
    if (gap > 3 || gap > bestGap || (gap === bestGap && best !== null && best.effectiveOn <= r.effectiveOn)) continue
    best = r
    bestGap = gap
  }
  return best
}

/** The provider's split row near the entry's day, if any (an owner's row does not record it). */
export function recordedBy(entry: Pick<SplitCalendarRow, 'effectiveOn'>, splits: readonly PriceSplitRow[]): PriceSplitRow | null {
  return nearest(entry, splits.filter((r) => r.source === 'provider'))
}

/** The split row of either source near the entry's day, if any. */
export function answeredBy(entry: Pick<SplitCalendarRow, 'effectiveOn'>, splits: readonly PriceSplitRow[]): PriceSplitRow | null {
  return nearest(entry, splits)
}

type Ratio = { numerator: number; denominator: number }

/** n/d against m/e: they differ by at most `ppm` millionths of the larger. Cross-multiplied in bigint, so no part overflows. */
export function sameRatio(a: Ratio, b: Ratio, ppm: number): boolean {
  const p = BigInt(a.numerator) * BigInt(b.denominator)
  const q = BigInt(b.numerator) * BigInt(a.denominator)
  const gap = p > q ? p - q : q - p
  return gap * 1_000_000n <= BigInt(ppm) * (p > q ? p : q)
}
