import type { ISODate } from '@st/core'
import type { VrCycleRow, VrFillRow, VrPendingRow, VrRunRow } from './repo-types'

export interface VrConfirmAllPlan {
  /** The rows Confirm all books, ascending date then id. */
  book: VrPendingRow[]
  /** The booked fills of the run on every (day, side) the rows cover; Confirm all deletes them. */
  replace: VrFillRow[]
  skippedUndated: number
  skippedOutsideCycle: number
  skippedSuperseded: number
}

const key = (day: ISODate, side: string) => `${day}|${side}`

/**
 * What Confirm all does, from the waiting rows and the booked fills (pure). A row is in scope when its date was read, is on or after the
 * current cycle's start (any date with no cycle yet) and is not after `today`. Of the in-scope rows of one (day, side) only those of the newest
 * screenshot (the highest capture id) are booked; the older screenshots' rows stay waiting and are counted superseded. The booked fills of the run
 * on those days and sides, dated on or after the cycle's start, are replaced. A row dated after today stays waiting and is counted nowhere.
 */
export function planVrConfirmAll(
  run: Pick<VrRunRow, 'id'>, rows: readonly VrPendingRow[], fills: readonly VrFillRow[], cycle: Pick<VrCycleRow, 'startDate'> | null, today: ISODate,
): VrConfirmAllPlan {
  const start = cycle?.startDate ?? null
  let skippedUndated = 0
  let skippedOutsideCycle = 0
  const inScope: VrPendingRow[] = []
  for (const r of rows) {
    if (r.runId !== run.id || r.status !== 'pending') continue
    if (!r.dateRead) skippedUndated++
    else if (start !== null && r.filledOn < start) skippedOutsideCycle++
    else if (r.filledOn <= today) inScope.push(r)
  }
  const newest = new Map<string, number>()
  for (const r of inScope) newest.set(key(r.filledOn, r.side), Math.max(newest.get(key(r.filledOn, r.side)) ?? 0, r.captureId))
  const book = inScope.filter((r) => r.captureId === newest.get(key(r.filledOn, r.side)))
    .sort((a, b) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : 0) || a.id - b.id)
  const days = new Set(book.map((r) => key(r.filledOn, r.side)))
  const replace = fills.filter((f) => f.runId === run.id && (start === null || f.filledOn >= start) && days.has(key(f.filledOn, f.side)))
  return { book, replace, skippedUndated, skippedOutsideCycle, skippedSuperseded: inScope.length - book.length }
}
