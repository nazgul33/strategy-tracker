import type { ISODate } from '@st/core'
import { existingEntry, matchIbFills, rowAsFill, type IbExisting } from './capture-match'
import { looseMarks, type IbBookedFill, type IbDayExpected } from './pending-labels'
import type { IbPendingRow } from './repo-types'

/** What the marks read of a waiting row (or of a row about to be one): its fill, the mark stored with it, and an id that is unique among the rows given. */
export type IbMarkRow = Pick<IbPendingRow, 'id' | 'side' | 'shares' | 'price' | 'filledOn' | 'orderPrice' | 'dupPrice'>

/**
 * The possible-duplicate marks the waiting rows would get now, against the fills booked since they arrived: the intake's own rule
 * (`matchIbFills`) with the booked fills as the only entries, over the rows that carry no stored mark. The caller leaves out the fills booked
 * from a screenshot. A row the rule drops (it equals a booked fill) cites its own price; a row it marks cites that price. Rows that already
 * carry a mark are not part of the run. Nothing is stored.
 */
function currentMarks(
  ticker: string, rows: readonly IbMarkRow[], booked: readonly Omit<IbExisting, 'kind'>[], today: ISODate,
): Map<number, bigint> {
  const open = new Map(rows.filter((r) => r.dupPrice === null).map((r) => [rowAsFill(r, ticker), r] as const))
  const marks = new Map<number, bigint>()
  if (open.size === 0) return marks
  const kept = new Map(matchIbFills(booked.map(existingEntry('booked')), [...open.keys()], today).rows.map((k) => [k.fill, k.dupPrice] as const))
  for (const [fill, row] of open) {
    const cited = kept.has(fill) ? kept.get(fill)! : row.price
    if (cited !== null) marks.set(row.id, cited)
  }
  return marks
}

/**
 * The possible-duplicate mark the list shows for each row that has one, by row id: the stored mark, else `currentMarks`, else `looseMarks`.
 * A fill booked from a screenshot marks no later row in either (a re-read that comes after it is caught by the intake's stored mark).
 * The list and the intake both call this, so that the intake's reply counts what the list will show. `rows` are the waiting rows of the days
 * (ascending id) and `booked` the fills booked for those days; only the order of the ids and their being unique matter, so the intake gives
 * the rows it is about to store the ids they will get after the rows that wait. Nothing is stored.
 */
export function shownMarks(
  ticker: string, rows: readonly IbMarkRow[], days: ReadonlyMap<ISODate, IbDayExpected>, booked: readonly IbBookedFill[], today: ISODate,
): Map<number, bigint> {
  const current = currentMarks(ticker, rows, booked.filter((f) => f.source !== 'capture'), today)
  const loose = looseMarks(rows, days, booked)
  const shown = new Map<number, bigint>()
  for (const r of rows) {
    const mark = r.dupPrice ?? current.get(r.id) ?? loose.get(r.id) ?? null
    if (mark !== null) shown.set(r.id, mark)
  }
  return shown
}
