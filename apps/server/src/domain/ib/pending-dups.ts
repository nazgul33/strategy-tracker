import type { ISODate } from '@st/core'
import { existingEntry, matchIbFills, rowAsFill, type IbExisting } from './capture-match'
import type { IbPendingRow } from './repo-types'

/**
 * The possible-duplicate marks the waiting rows would get now, against the fills booked since they arrived: the intake's own rule
 * (`matchIbFills`) with the booked fills as the only entries, over the rows that carry no stored mark. A row the rule drops (it equals a booked
 * fill) cites its own price; a row it marks cites that price. Rows that already carry a mark are not part of the run. Nothing is stored.
 */
export function currentMarks(
  ticker: string, rows: readonly IbPendingRow[], booked: readonly Omit<IbExisting, 'kind'>[], today: ISODate,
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
