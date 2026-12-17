import { prevTradingDay, type ISODate } from '@st/calendar'
import type { SplitEvent } from '@st/market-data'
import type { NewPriceSplit, PendingSplitRow } from '../domain/repo-types'
import { cycleAssumes } from '../domain/ib/split-cycles-rule'
import { sameRatio } from '../domain/split-calendar'
import type { RecordedContext, RecordSplitsOptions } from './splits'

/** A pending split joins a call that does not report it only when it was last tried this long ago (or the call is the sweep's). */
export const PENDING_RETRY_MS = 3_600_000

/** `reported`: the request's own list or a pending row; `joined`: a split a refresh answer added. */
export type SplitOrigin = 'reported' | 'joined'

export interface DueSplit {
  event: SplitEvent
  origin: SplitOrigin
  quiet: boolean
  /** A pending row exists for its day. */
  stored: boolean
}

/** A split dated this many trading days before today or later counts as recent. */
export const RECENT_TRADING_DAYS = 10

/** The first day that counts as recent: the `RECENT_TRADING_DAYS`-th trading day before `today`. */
export function recentFromDay(today: ISODate): ISODate {
  let day = today
  for (let i = 0; i < RECENT_TRADING_DAYS; i++) day = prevTradingDay(day)
  return day
}

/**
 * A written member with a stored price before it is announced when reported by a call that was not quiet, dated on or after
 * `recentFrom` (`recentFromDay(today)`), or on or after a start in `starts` (null: the starts could not be read, every member counts as
 * current). The caller announces a replaced owner's row and an amendment whatever this answers.
 */
export function announced(m: Pick<DueSplit, 'origin' | 'quiet'>, effectiveOn: ISODate, recentFrom: ISODate, starts: readonly ISODate[] | null): boolean {
  if (m.origin === 'reported' && !m.quiet) return true
  if (effectiveOn >= recentFrom || starts === null) return true
  return starts.some((start) => cycleAssumes({ startDate: start }, effectiveOn))
}

/**
 * Sets `older` on the carrier: the newest announced member whose origin is 'reported', else the newest announced member; none announced:
 * nobody. `older` lists the quiet members; one recorded `alone` changed no stored price and is left out.
 */
export function addSummary(members: { split: NewPriceSplit; origin: SplitOrigin; ctx: RecordedContext }[]): void {
  const announcedOnes = members.filter((m) => m.ctx.announce)
  const carrier = announcedOnes.filter((m) => m.origin === 'reported').at(-1) ?? announcedOnes.at(-1)
  if (carrier === undefined) return
  carrier.ctx.older = members.filter((m) => !m.ctx.announce && !m.ctx.alone)
    .map((m) => ({ effectiveOn: m.split.effectiveOn, numerator: m.split.numerator, denominator: m.split.denominator }))
}

export const oldestDue = (list: readonly DueSplit[]): DueSplit[] => [...list].sort((a, b) => (a.event.date < b.event.date ? -1 : a.event.date > b.event.date ? 1 : 0))

/**
 * The request's splits and the pending rows that join it, oldest first. A day the request reports with no row, or with a row of another
 * ratio, is due at once with the request's ratio and takes the row's `quiet` (how the split first arrived); a day it reports with the row's
 * own ratio, like a row it does not report, joins only when `opts.retryAll` or its last try is at least `PENDING_RETRY_MS` old. A day
 * reported twice counts once.
 */
export function dueSplits(reported: readonly SplitEvent[], pending: readonly PendingSplitRow[], opts: RecordSplitsOptions, nowMs: number): DueSplit[] {
  const rows = new Map(pending.map((r) => [r.effectiveOn, r]))
  const due = new Map<ISODate, DueSplit>()
  for (const event of reported) {
    if (due.has(event.date)) continue
    const row = rows.get(event.date)
    if (row !== undefined && sameRatio(row, event, 0) && opts.retryAll !== true && nowMs - row.lastTriedAtMs < PENDING_RETRY_MS) continue
    due.set(event.date, { event, origin: 'reported', quiet: row === undefined ? opts.quiet === true : row.quiet, stored: row !== undefined })
  }
  for (const row of pending) {
    if (due.has(row.effectiveOn)) continue
    if (opts.retryAll !== true && nowMs - row.lastTriedAtMs < PENDING_RETRY_MS) continue
    const event = { date: row.effectiveOn, numerator: row.numerator, denominator: row.denominator }
    due.set(row.effectiveOn, { event, origin: 'reported', quiet: row.quiet, stored: true })
  }
  return oldestDue([...due.values()])
}
