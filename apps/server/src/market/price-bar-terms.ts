import type { ISODate } from '@st/calendar'

export interface TermsComparison {
  compared: number
  differed: number
  factorPpm: number | null
  first: { key: number | string; stored: bigint; fetched: bigint } | null
  /** The day the figures come from: the newest carrying day whose own entries mostly moved, else the newest carrying day, else the newest moved day (null when nothing moved). */
  through: ISODate | null
}

// the keys of one comparison are all numbers or all strings (ISO dates)
const before = (a: number | string, b: number | string): boolean => (typeof a === 'number' && typeof b === 'number' ? a < b : String(a) < String(b))

/** Two prices differ when one is 1.4 times the other or more, either way: the line of a move too large for one day's trading (IB's candle check), not the collector's. */
export const differs = (a: bigint, b: bigint): boolean => (a < b ? b * 10n >= a * 14n : a * 10n >= b * 14n)

/** The collector's own line: two prices are in other terms when one is 1.1 times the other or more, either way. */
export const shifted = (a: bigint, b: bigint): boolean => (a < b ? b * 10n >= a * 11n : a * 10n >= b * 11n)

/** The fewest moved candles that can make a change of terms: one or two corrected candles are revisions. */
export const MIN_DIFFERED = 3

/**
 * Over the entries present on both sides (a stored value of 0 or less is not compared): which of them moved, by `shifted`, and
 * whether the terms changed. A change of terms moves every entry before one day and leaves the ones from that day on as they
 * were, so a day D carries the change when more than half of the compared entries dated on or before D moved and at least
 * `MIN_DIFFERED` did (`dayOf` gives an entry's day); a revision dated after the change does not outvote it, and one or two
 * corrected entries carry nothing.
 *
 * When some day carries, the figures are those of the newest carrying day whose own compared entries mostly moved (more than half
 * of the ones dated that day; the newest carrying day when none qualifies, so that one revised entry after the change does not
 * pull `through` past the day of the change): `through` is that day, `compared` and `differed` count the entries dated on or
 * before it, `factorPpm` is the median of fetched * 1_000_000 / stored among its moved entries (the lower
 * middle one of an even count). When none does, they are those of the newest moved day: `through` is it (null when nothing
 * moved), `compared` counts the entries up to it (all of them when nothing moved), `differed` and `factorPpm` cover every moved
 * one. Either way `first` is the moved entry with the smallest key, and the figures that carry satisfy `termsMoved`.
 */
export function compareTerms<K extends number | string>(
  stored: ReadonlyMap<K, bigint>, fetched: ReadonlyMap<K, bigint>, dayOf: (key: K) => ISODate,
): TermsComparison {
  const days: ISODate[] = []
  const movedOnes: { key: K; day: ISODate; was: bigint; now: bigint }[] = []
  for (const [key, was] of stored) {
    const now = fetched.get(key)
    if (now === undefined || was <= 0n) continue
    const day = dayOf(key)
    days.push(day)
    if (shifted(was, now)) movedOnes.push({ key, day, was, now })
  }
  const upTo = (day: ISODate) => ({ compared: days.filter((d) => d <= day).length, moved: movedOnes.filter((e) => e.day <= day) })
  const movedDays = [...new Set(movedOnes.map((e) => e.day))].sort()
  let through: ISODate | null = movedDays.length === 0 ? null : movedDays[movedDays.length - 1]!
  let carrying: ISODate | null = null
  for (const day of movedDays.slice().reverse()) {
    const { compared, moved } = upTo(day)
    if (moved.length * 2 <= compared || moved.length < MIN_DIFFERED) continue
    carrying ??= day
    if (movedOnes.filter((e) => e.day === day).length * 2 > days.filter((d) => d === day).length) { carrying = day; break }
  }
  if (carrying !== null) through = carrying
  const scope = through === null ? { compared: days.length, moved: movedOnes } : upTo(through)
  const factors = scope.moved.map((e) => (e.now * 1_000_000n) / e.was).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const factorPpm = factors.length === 0 ? null : Number(factors[Math.floor((factors.length - 1) / 2)]!)
  let first: TermsComparison['first'] = null
  for (const e of scope.moved) if (first === null || before(e.key, first.key)) first = { key: e.key, stored: e.was, fetched: e.now }
  return { compared: scope.compared, differed: scope.moved.length, factorPpm, first, through }
}

/**
 * More than half of the compared ones differ, and at least `MIN_DIFFERED` of them. The figures `compareTerms` answers are those
 * of the newest day that carries, or of the newest moved day when none does. The figures of a carried day always pass this test;
 * the figures of the no-carry case never do, because the newest moved day counts every moved entry and would have carried.
 */
export const termsMoved = (c: TermsComparison): boolean => c.differed * 2 > c.compared && c.differed >= MIN_DIFFERED

/** a within `ppm` millionths of b, either way (of b: the stored value). */
export const within = (a: bigint, b: bigint, ppm: bigint): boolean => (a < b ? b - a : a - b) * 1_000_000n <= ppm * b

const AGREE_PPM = 20_000n // 2%

/** Of the entries present on both sides with a stored value above 0: how many, and how many came back within 2% of the stored value. */
export function agreement<K extends number | string>(stored: ReadonlyMap<K, bigint>, fetched: ReadonlyMap<K, bigint>): { compared: number; agreed: number } {
  let compared = 0
  let agreed = 0
  for (const [key, was] of stored) {
    const now = fetched.get(key)
    if (now === undefined || was <= 0n) continue
    compared++
    if (within(now, was, AGREE_PPM)) agreed++
  }
  return { compared, agreed }
}

/** More than half agree. False when nothing was compared. */
export const termsAgree = (a: { compared: number; agreed: number }): boolean => a.agreed * 2 > a.compared

/** A split of the calendar the collector looks for in the candles. */
export interface CalendarFactor {
  effectiveOn: ISODate
  numerator: number
  denominator: number
  /** When the calendar first listed the entry, epoch milliseconds (`split_calendar.first_seen_at`); the job's late-entry step reads it. */
  firstSeenAtMs?: number
}

const MATCH_PPM = 10_000n // 1%

/**
 * Over the entries dated before the entry's day (a split moves every candle before it): how many are compared (a stored value above
 * 0, present on both sides) and how many came back within 1% of stored * denominator / numerator, compared as
 * fetched * numerator against stored * denominator, so that nothing is rounded. `factorPpm` is the median of fetched over stored of
 * the matching ones in millionths (the lower middle one of an even count), `through` the day of the newest matching one.
 */
export function calendarShown<K extends number | string>(
  stored: ReadonlyMap<K, bigint>, fetched: ReadonlyMap<K, bigint>, dayOf: (key: K) => ISODate, entry: CalendarFactor,
): { compared: number; matched: number; factorPpm: number | null; through: ISODate | null } {
  const n = BigInt(entry.numerator)
  const d = BigInt(entry.denominator)
  const factors: bigint[] = []
  let compared = 0
  let through: ISODate | null = null
  for (const [key, was] of stored) {
    const now = fetched.get(key)
    if (now === undefined || was <= 0n) continue
    const day = dayOf(key)
    if (day >= entry.effectiveOn) continue
    compared++
    if (!within(now * n, was * d, MATCH_PPM)) continue
    factors.push((now * 1_000_000n) / was)
    if (through === null || day > through) through = day
  }
  factors.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const factorPpm = factors.length === 0 ? null : Number(factors[Math.floor((factors.length - 1) / 2)]!)
  return { compared, matched: factors.length, factorPpm, through }
}

/** The figures of a comparison for a log line: the counts, the factor and the first differing entry (a candle's start as an ISO instant). */
export function termsLine(ticker: string, size: string, range: string, c: TermsComparison): string {
  const first = c.first === null ? '' : ` first ${typeof c.first.key === 'number' ? new Date(c.first.key * 1000).toISOString() : c.first.key} stored ${c.first.stored} fetched ${c.first.fetched}`
  return `${ticker} ${size} ${range} compared ${c.compared} differed ${c.differed} factor ${c.factorPpm}${first}`
}

/** The figures of a calendar match for a log line: the entry's day and ratio and what the candles showed. */
export function calendarLine(ticker: string, size: string, range: string, entry: CalendarFactor, shown: ReturnType<typeof calendarShown>): string {
  return `${ticker} ${size} ${range} entry ${entry.effectiveOn} ${entry.numerator}-for-${entry.denominator} compared ${shown.compared} matched ${shown.matched} factor ${shown.factorPpm} through ${shown.through}`
}
