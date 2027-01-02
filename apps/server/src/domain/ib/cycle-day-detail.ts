import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { assumption } from './assumed'
import { assumedDayViews, type IbAssumedDayView } from './assumed-views'
import { headOf, isCycleDay } from './cycle-days'
import { cycleOfLog, logContextOf, logDto, type IbLogDto } from './day-log'
import { fixedDayOf, storedDaysOf } from './day-plan'
import { fillDto, type IbFillDto } from './entry-views'
import { cycleFillRows, isLatestCycle, type IbParts } from './load'
import { loggedSeq } from './log-light'
import type { IbCycleRow, IbDayCancelRow, IbDayLogRowAt, IbDayPartRow } from './repo-types'
import type { IbFixedDay, IbVoidedList } from './view-types'

export interface IbRunDayDetail {
  date: ISODate; cycleSeq: number
  /** Every row of the date, ascending id. */
  rows: (IbLogDto & { at: number })[]
  headId: number | null
  /** Latest cycle, the date an assumed day. */
  assumed: IbAssumedDayView | null
  /** That assumed day is open: "Settle this day on the Pending tab". */
  open: boolean
  /** The cycle's booked fills dated that day, ascending id. */
  fills: IbFillDto[]
  notCountedYet: boolean
  /** The day's stored parts and cancel mark (`fixedDayOf`), `differs` always empty; null with neither, and when the parts are another cycle's. */
  fixed: IbFixedDay | null
  /** The day's voided lists of this cycle, newest first. */
  voided: IbVoidedList[]
}
/** What is stored of one day of the run: its part rows, its cancel mark and its voided parts. */
export interface IbStoredDayRows { parts: readonly IbDayPartRow[]; cancel: IbDayCancelRow | null; voided?: readonly (IbDayPartRow & { voided: number })[] }

function voidedListsOf(parts: IbParts, rows: readonly (IbDayPartRow & { voided: number })[], cycle: IbCycleRow): IbVoidedList[] {
  const numbers = [...new Set(rows.map((r) => r.voided))].sort((a, b) => b - a)
  return numbers.flatMap((n) => {
    const [day] = storedDaysOf(rows.filter((r) => r.voided === n))
    if (!isCycleDay(parts, day!, cycle)) return []
    return [{ n, fixedAt: Math.max(day!.limit?.fixedAt ?? 0, day!.close?.fixedAt ?? 0), orders: day!.orders ?? [] }]
  })
}

/** Null when `date` is no day of the cycle: no row of the date in it, no fill of it on that date. */
export function cycleDayDetail(
  parts: IbParts, rows: readonly IbDayLogRowAt[], stored: IbStoredDayRows, cycle: IbCycleRow, date: ISODate,
): IbRunDayDetail | null {
  const own = rows.filter((r) => r.tradeDate === date && cycleOfLog(parts.cycles, { tradeDate: date, cycleSeq: loggedSeq(r.stateJson) })?.seq === cycle.seq)
    .sort((a, b) => a.id - b.id)
  const fills = cycleFillRows(parts, cycle).filter((f) => f.filledOn === date).sort((a, b) => a.id - b.id)
  if (own.length === 0 && fills.length === 0) return null
  const a = isLatestCycle(parts, cycle) ? assumption(parts, cycle) : null
  const assumed = a === null ? null : assumedDayViews(a, nextTradingDay(date)).find((v) => v.date === date) ?? null
  const ctx = logContextOf(parts)
  const [day] = storedDaysOf(stored.parts)
  const fixed = day === undefined || isCycleDay(parts, day, cycle) ? fixedDayOf(stored.parts, stored.cancel, date, null) : null
  return {
    date, cycleSeq: cycle.seq, rows: own.map((r) => ({ ...logDto(r, ctx), at: r.at })), headId: headOf(own)?.id ?? null,
    assumed, open: assumed?.open ?? false, fills: fills.map((f) => fillDto(f, parts.cycles)), notCountedYet: a?.notCountedYet === date, fixed,
    voided: voidedListsOf(parts, stored.voided ?? [], cycle),
  }
}
