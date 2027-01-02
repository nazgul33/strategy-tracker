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
