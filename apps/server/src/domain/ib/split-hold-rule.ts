import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { IbHoldRow } from './repo-types'

/** The newest open `split-suspected` hold, null for none. */
export function openSplitHold(holds: readonly IbHoldRow[]): IbHoldRow | null {
  return holds.filter((h) => h.toDate === null && h.reason === 'split-suspected').at(-1) ?? null
}

/** The day a split would take effect for the hold: its own day for `premarket`, else the previous trading day of the hold's first day. */
export function holdSplitOn(hold: Pick<IbHoldRow, 'fromDate' | 'splitTrigger'>): ISODate {
  return hold.splitTrigger === 'premarket' ? hold.fromDate : prevTradingDay(hold.fromDate)
}

/**
 * An answer dated `day` covers the hold: `day >= fromDate` for `premarket`, `day >= prevTradingDay(fromDate)` for `closes`, `missing` and a hold
 * with no trigger (the rule `splitSuspected` uses to stop asking: a correction dated the day before the hold or later).
 */
export function coversHold(hold: Pick<IbHoldRow, 'fromDate' | 'splitTrigger'>, day: ISODate): boolean {
  return day >= holdSplitOn(hold)
}

/**
 * A split recorded for `day` explains the hold, so recording it releases the run: `prev2 < day <= lastDate` for `closes`, `missing` and a hold with no
 * trigger (the window `splitSuspected` uses: `lastDate` is `holdSplitOn`, `prev2` the trading day before it), `day === fromDate` for `premarket`.
 * Narrower than `coversHold`, which is what a run's own answer needs: a split dated long after the days that raised the hold explains nothing.
 */
export function explainsHold(hold: Pick<IbHoldRow, 'fromDate' | 'splitTrigger'>, day: ISODate): boolean {
  if (hold.splitTrigger === 'premarket') return day === hold.fromDate
  const lastDate = holdSplitOn(hold)
  return day > prevTradingDay(lastDate) && day <= lastDate
}
