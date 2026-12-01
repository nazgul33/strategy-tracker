import type { ISODate } from '@st/calendar'

export interface TermsComparison {
  compared: number
  differed: number
  factorPpm: number | null
  first: { key: number | string; stored: bigint; fetched: bigint } | null
  /** The day of the newest entry that differs; null when none does. */
  through: ISODate | null
}

// the keys of one comparison are all numbers or all strings (ISO dates)
const before = (a: number | string, b: number | string): boolean => (typeof a === 'number' && typeof b === 'number' ? a < b : String(a) < String(b))

/** Two prices differ when one is 1.4 times the other or more, either way: the one definition of a change of terms. */
export const differs = (a: bigint, b: bigint): boolean => (a < b ? b * 10n >= a * 14n : a * 10n >= b * 14n)

/**
 * Counts the entries present on both sides whose values differ by a factor of 1.4 or more either way; a stored value of 0 or
 * less is not compared. `factorPpm` is the median of fetched * 1_000_000 / stored among the ones that differ (the lower middle
 * one of an even count), null when none differs; `first` is the differing entry with the smallest key.
 *
 * A change of terms moves every entry before one day and leaves the ones from that day on as they were, so the entries dated
 * after the newest one that differs say nothing about it: when something differs, `compared` counts only the compared entries
 * dated on or before `through`, the day of the newest differing one (`dayOf` gives an entry's day). When nothing differs it
 * counts them all.
 */
export function compareTerms<K extends number | string>(
  stored: ReadonlyMap<K, bigint>, fetched: ReadonlyMap<K, bigint>, dayOf: (key: K) => ISODate,
): TermsComparison {
  const days: ISODate[] = []
  const factors: bigint[] = []
  let first: TermsComparison['first'] = null
  let through: ISODate | null = null
  for (const [key, was] of stored) {
    const now = fetched.get(key)
    if (now === undefined || was <= 0n) continue
    const day = dayOf(key)
    days.push(day)
    if (!differs(was, now)) continue
    factors.push((now * 1_000_000n) / was)
    if (first === null || before(key, first.key)) first = { key, stored: was, fetched: now }
    if (through === null || day > through) through = day
  }
  factors.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const median = factors.length === 0 ? null : Number(factors[Math.floor((factors.length - 1) / 2)]!)
  const compared = through === null ? days.length : days.filter((d) => d <= through!).length
  return { compared, differed: factors.length, factorPpm: median, first, through }
}

/** More than half of the compared ones differ. False when nothing was compared. */
export const termsMoved = (c: TermsComparison): boolean => c.differed * 2 > c.compared

/** The figures of a comparison for a log line: the counts, the factor and the first differing entry (a candle's start as an ISO instant). */
export function termsLine(ticker: string, size: string, range: string, c: TermsComparison): string {
  const first = c.first === null ? '' : ` first ${typeof c.first.key === 'number' ? new Date(c.first.key * 1000).toISOString() : c.first.key} stored ${c.first.stored} fetched ${c.first.fetched}`
  return `${ticker} ${size} ${range} compared ${c.compared} differed ${c.differed} factor ${c.factorPpm}${first}`
}
