import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { assumption } from './assumed'
import { assumedDayViews, type IbAssumedDayView } from './assumed-views'
import { headOf } from './cycle-days'
import { cycleOfLog, logContextOf, logDto, type IbLogDto } from './day-log'
import { fillDto, type IbFillDto } from './entry-views'
import type { IbParts } from './load'
import type { IbCycleRow, IbDayLogRowAt } from './repo-types'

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
}

/** Null when `date` is no day of the cycle: no row of the date in it, no fill of it on that date. */
export function cycleDayDetail(parts: IbParts, rows: readonly IbDayLogRowAt[], cycle: IbCycleRow, date: ISODate): IbRunDayDetail | null {
  const own = cycleOfLog(parts.cycles, date)?.seq === cycle.seq ? rows.filter((r) => r.tradeDate === date).sort((a, b) => a.id - b.id) : []
  const next = parts.cycles.find((c) => c.seq === cycle.seq + 1)
  const fills = parts.fills
    .filter((f) => f.filledOn === date && f.id > cycle.openFillId && (next === undefined || f.id <= next.openFillId))
    .sort((a, b) => a.id - b.id)
  if (own.length === 0 && fills.length === 0) return null
  const a = parts.cycles.at(-1)?.id === cycle.id ? assumption(parts, cycle) : null
  const assumed = a === null ? null : assumedDayViews(a, nextTradingDay(date)).find((v) => v.date === date) ?? null
  const ctx = logContextOf(parts)
  return {
    date, cycleSeq: cycle.seq, rows: own.map((r) => ({ ...logDto(r, ctx), at: r.at })), headId: headOf(own)?.id ?? null,
    assumed, open: assumed?.open ?? false, fills: fills.map((f) => fillDto(f, parts.cycles)), notCountedYet: a?.notCountedYet === date,
  }
}
