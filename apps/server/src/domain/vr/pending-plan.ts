import type { ISODate } from '@st/core'
import { entryIdentity } from './capture-identity'
import { withoutConfirmed, withoutShownRows } from './pending-dups'
import type { VrCycleRow, VrFillRow, VrPendingRow, VrRunRow, VrShownRow } from './repo-types'

export interface VrConfirmAllPlan {
  /** The rows Confirm all books, ascending date then id. */
  book: VrPendingRow[]
  /** The booked fills of the run on every (day, side) the rows cover that the newest screenshot did not show; Confirm all deletes them. */
  replace: VrFillRow[]
  skippedUndated: number
  skippedOutsideCycle: number
  skippedSuperseded: number
  /** Rows dated after today. */
  skippedFuture: number
  /** Rows whose mark cites another day or an impossible price (`marked` of the call), and rows that are exact copies of another row of their screenshot: left waiting. */
  skippedMarked: number
}

const key = (day: ISODate, side: string) => `${day}|${side}`
/** The ids of the waiting rows that copy another row of their capture (one full identity, executed shares and price): all but the one kept, the one with a fee read, then the lowest fee, then the lowest id. */
function copiesAmong(rows: readonly VrPendingRow[]): Set<number> {
  const groups = new Map<string, VrPendingRow[]>()
  for (const r of rows) {
    const id = entryIdentity({ kind: 'waiting', ...r })
    if (id === null) continue
    const k = JSON.stringify([r.captureId, id, r.shares, r.price.toString()])
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  const out = new Set<number>()
  for (const g of groups.values()) {
    const sorted = [...g].sort((a, b) => (a.fee === b.fee ? a.id - b.id : a.fee === null ? 1 : b.fee === null ? -1 : a.fee - b.fee))
    sorted.slice(1).forEach((r) => out.add(r.id))
  }
  return out
}

const byDateThenId = (a: VrPendingRow, b: VrPendingRow) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : 0) || a.id - b.id

/**
 * What Confirm all does, from the run's rows (any status), the booked fills and the shown records (pure). A waiting row is in scope when its date
 * was read, is on or after the current cycle's start (any date with no cycle yet) and is not after `today` (one after today stays waiting:
 * `skippedFuture`; one in `marked`, a row whose mark cites another day or an impossible price, stays waiting too, and so does all but one of the rows of a capture that are exact copies (one full identity, executed shares and price): `skippedMarked`). For each (day, side) with an in-scope waiting row, the newest screenshot is the highest capture id over the day and side's
 * in-scope waiting rows, its confirmed rows (whatever their date read) and the shown records. Confirm all books that screenshot's waiting rows and the
 * older waiting rows it showed (a shown record with `pendingId`, not `updates`); every other waiting row of the day and side stays waiting and is
 * counted superseded (an older row it updates, too: the updating row books instead). A (day, side) with nothing to book is not touched. The booked
 * fills of the run on a (day, side) that books, dated on or after the cycle's start, are replaced, except the fills the newest screenshot showed
 * (a shown record with `fillId`, not `updates`) and the fills its own confirmed rows made, or the confirmed rows it showed (each confirmed row keeps
 * at most one fill equal to it in value). A rejected row it showed, or a waiting row it showed that this press does not book, keeps at most one
 * fill equal to it in side, shares, price and date. A fill a row of the screenshot updates (`updates`) is replaced, by that row. A (day, side)
 * whose newest screenshot's capture id is at or below `shownFrom` (read before shown records were kept) replaces nothing.
 */
export function planVrConfirmAll(
  run: Pick<VrRunRow, 'id'>, rows: readonly VrPendingRow[], fills: readonly VrFillRow[], shown: readonly VrShownRow[],
  cycle: Pick<VrCycleRow, 'startDate'> | null, today: ISODate, shownFrom = 0, marked: ReadonlySet<number> = new Set(),
): VrConfirmAllPlan {
  const start = cycle?.startDate ?? null
  let skippedUndated = 0
  let skippedOutsideCycle = 0
  let skippedFuture = 0
  let skippedMarked = 0
  const inScope: VrPendingRow[] = []
  const dated = rows.filter((r) => r.runId === run.id && r.status === 'pending' && r.dateRead && (start === null || r.filledOn >= start) && r.filledOn <= today)
  const copies = copiesAmong(dated)
  for (const r of rows) {
    if (r.runId !== run.id || r.status !== 'pending') continue
    if (!r.dateRead) skippedUndated++
    else if (start !== null && r.filledOn < start) skippedOutsideCycle++
    else if (r.filledOn > today) skippedFuture++
    else if (marked.has(r.id) || copies.has(r.id)) skippedMarked++
    else inScope.push(r)
  }
  const inScopeKeys = new Set(inScope.map((r) => key(r.filledOn, r.side)))
  const confirmed = rows.filter((r) => r.runId === run.id && r.status === 'confirmed' && inScopeKeys.has(key(r.filledOn, r.side)))
  const records = shown.filter((s) => s.runId === run.id && inScopeKeys.has(key(s.filledOn, s.side)))
  // The newest screenshot of a (day, side): a newer screenshot whose rows were all confirmed by hand, or whose fills were all shown, still supersedes
  // an older one's waiting rows. Rejected rows do not count.
  const newest = new Map<string, number>()
  const seenCapture = (r: { filledOn: ISODate; side: string; captureId: number }) => newest.set(key(r.filledOn, r.side), Math.max(newest.get(key(r.filledOn, r.side)) ?? 0, r.captureId))
  inScope.forEach(seenCapture)
  confirmed.forEach(seenCapture)
  records.forEach(seenCapture)
  const isNewest = (r: { filledOn: ISODate; side: string; captureId: number }) => newest.get(key(r.filledOn, r.side)) === r.captureId
  const ofNewest = records.filter(isNewest)
  // A record counts on the (day, side) it was made for: an entry edited to another day or side since is not shown there.
  const entryKey = (s: VrShownRow, id: number) => `${key(s.filledOn, s.side)}#${id}`
  const showedFill = new Set(ofNewest.filter((s) => s.fillId !== null && !s.updates).map((s) => entryKey(s, s.fillId!)))
  const showedRow = new Set(ofNewest.filter((s) => s.pendingId !== null && !s.updates).map((s) => entryKey(s, s.pendingId!)))
  const rowShown = (r: VrPendingRow) => showedRow.has(`${key(r.filledOn, r.side)}#${r.id}`)
  const book = inScope.filter((r) => isNewest(r) || rowShown(r)).sort(byDateThenId)
  // A (day, side) whose newest screenshot was read before shown records were kept (`vrShownFrom`) books its rows and replaces nothing.
  const days = new Set(book.map((r) => key(r.filledOn, r.side)).filter((k) => newest.get(k)! > shownFrom))
  const candidates = fills.filter((f) => f.runId === run.id && (start === null || f.filledOn >= start) && days.has(key(f.filledOn, f.side)) && !showedFill.has(`${key(f.filledOn, f.side)}#${f.id}`))
  const kept = confirmed.filter((r) => isNewest(r) || rowShown(r)).sort((a, b) => a.id - b.id)
  // A rejected row, or a waiting row this press does not book (undated, say), that the newest screenshot showed: the fill it showed may be
  // one the owner typed, which has no identity to be shown by, so the row keeps one booked fill equal to it.
  const booking = new Set(book.map((r) => r.id))
  const byId = new Map(rows.filter((r) => r.runId === run.id).map((r) => [r.id, r]))
  const unbooked = [...new Set(ofNewest.filter((s) => s.pendingId !== null && !s.updates).map((s) => s.pendingId!))]
    .map((id) => byId.get(id)).filter((r): r is VrPendingRow => r !== undefined && (r.status === 'rejected' || (r.status === 'pending' && !booking.has(r.id))))
    .filter((r) => rowShown(r)).sort((a, b) => a.id - b.id)
  const replace = withoutShownRows(withoutConfirmed(candidates, kept), unbooked)
  return { book, replace, skippedUndated, skippedOutsideCycle, skippedSuperseded: inScope.length - book.length, skippedFuture, skippedMarked }
}
