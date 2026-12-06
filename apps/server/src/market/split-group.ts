import type { ISODate } from '@st/calendar'
import type { SplitEvent } from '@st/market-data'
import type { PendingSplitRow } from '../domain/repo-types'
import type { RecordSplitsOptions } from './splits'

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

export const oldestDue = (list: readonly DueSplit[]): DueSplit[] => [...list].sort((a, b) => (a.event.date < b.event.date ? -1 : a.event.date > b.event.date ? 1 : 0))

/**
 * The request's splits and the pending rows that join it, oldest first. A day the request reports keeps the request's ratio and takes the
 * pending row's `quiet` (how the split first arrived); a pending row the request does not report joins only when `opts.retryAll` or its last
 * try is at least `PENDING_RETRY_MS` old. A day reported twice counts once.
 */
export function dueSplits(reported: readonly SplitEvent[], pending: readonly PendingSplitRow[], opts: RecordSplitsOptions, nowMs: number): DueSplit[] {
  const rows = new Map(pending.map((r) => [r.effectiveOn, r]))
  const due = new Map<ISODate, DueSplit>()
  for (const event of reported) {
    if (due.has(event.date)) continue
    const row = rows.get(event.date)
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
