import type { ISODate } from '@st/core'
import { utcStampDate } from '../../db/utc-stamp'
import { fillEntryKey, pendingEntryKey } from './capture-identity'
import { isCorrectionStale, type CorrectionRow } from './correction-types'
import { classifyOrderType } from './order-type'
import { isBrokerEvidence, isBrokerRow, readOf, type PendingEvidence } from '../pending-evidence'
import { todayEt } from '../ny-time'
import type { MrPick, ViewItem, ViewLine, ViewTag } from '../pending-view'
import type { FillRow, PendingRow, RunRow } from '../repo-types'
import { isEditedRead } from '../vision-records'

/** A waiting row, or an open correction, as placed in a group. `ordinal` is the row's screenshot number in the group; null for a row with no capture. */
export interface Placed { row: PendingRow; read: PendingEvidence | undefined; day: string; ordinal: number | null; placed: boolean; undated: boolean }

export interface ImageFlags { hasImage: boolean; imageKept: boolean }

/** The New York day a row was stored on: its `createdAt` is a UTC stamp. Null when the stamp cannot be read. */
function createdOn(createdAt: string): ISODate | null {
  const at = utcStampDate(createdAt)
  return Number.isNaN(at.getTime()) ? null : (todayEt(at) as ISODate)
}

/**
 * A waiting row stores no `date_read` (plan call P1): it is undated when its read has no date and its stored date is still the New York day of its
 * `createdAt`, the day the intake gave it. An edit to another date makes it dated; a row with no read is dated.
 */
export function isUndatedRow(row: PendingRow, read: PendingEvidence | undefined): boolean {
  return read !== undefined && !isBrokerEvidence(read) && read.filledOn === null && row.filledOn === createdOn(row.createdAt)
}

/** A field vision did not read and nobody filled: no ticker, a side that is not buy or sell, no shares or no price. */
const missingField = (row: PendingRow): boolean =>
  row.ticker.trim() === '' || (row.side !== 'buy' && row.side !== 'sell') || !(row.shares > 0) || !(row.price > 0n)

/** The row as it stands against what was read: an edit (`PUT /api/mr/pending/:id`) changes the row, never the read. */
const editedRow = (row: PendingRow, ev: PendingEvidence | undefined): boolean => {
  const read = readOf(ev)
  return read !== undefined && isEditedRead(read, { side: row.side, shares: row.shares, price: row.price, filledOn: row.filledOn, fee: row.fee, orderPrice: read.orderPrice }, row.fee !== read.fee)
}

export function rowItem(p: Placed, run: RunRow, today: ISODate, flags: ImageFlags, pick: MrPick, mergeHint: boolean): ViewItem {
  const { row, read } = p
  const broker = isBrokerRow(row)
  // A broker row has no order identity of a screenshot read: it pairs by price, shares and fee, and is held apart from booked broker fills (`apart`).
  const ident = readOf(read)
  const tags: ViewTag[] = []
  if (pick.held.some((b) => b.matchesOrder)) tags.push({ t: 'matches-order' })
  if (mergeHint) tags.push({ t: 'merge-hint' })
  if (pick.needsBucket) tags.push({ t: 'needs-bucket' })
  const edited = editedRow(row, read)
  if (edited) tags.push({ t: 'edited' })
  if (p.undated) tags.push({ t: 'undated', day: p.day, shot: p.ordinal ?? 0, placed: p.placed })
  const disabled = run.status === 'closed' ? 'run-closed' : missingField(row) ? 'missing' : row.ticker !== run.ticker ? 'ticker-mismatch' : p.day > today ? 'after-today' : null
  return {
    view: {
      key: `L${row.id}`, side: row.side, filledOn: row.filledOn, orderPrice: read === undefined || read.orderPriceRead === false ? null : read.orderPrice,
      orderType: read?.orderType ?? null, shares: row.shares, orderedShares: read?.orderedShares ?? null, price: row.price, fee: row.fee,
      shot: broker ? null : p.ordinal, badge: null, source: broker ? 'broker' : 'screenshot', bucket: null, captureId: broker ? null : row.captureId, ...flags, edited, tags,
      handOnly: p.undated ? 'undated' : null, disabled, notAlone: null, pick,
    },
    orderKey: pendingEntryKey(row, ident && { ...ident, orderType: ident.orderType === null ? null : classifyOrderType(ident.orderType) }),
    link: null,
  }
}

/** The group an open correction belongs to: its fill's day and side, or the booked day and side for a fill that is gone. */
export function correctionPlace(c: CorrectionRow, fill: FillRow | undefined): { day: ISODate; side: 'buy' | 'sell' } {
  return fill === undefined ? { day: c.bookedFilledOn, side: c.side } : { day: fill.filledOn, side: fill.side }
}

export function correctionItem(c: CorrectionRow, fill: FillRow | undefined, run: RunRow, ordinal: number | null, flags: ImageFlags): ViewItem {
  const { day, side } = correctionPlace(c, fill)
  return {
    view: {
      key: `C${c.id}`, side, filledOn: day, orderPrice: null, orderType: null, shares: c.proposedShares ?? fill?.shares ?? c.bookedShares, orderedShares: null,
      price: c.proposedPrice, fee: c.proposedFee ?? fill?.fee ?? c.bookedFee, shot: ordinal, badge: null, source: 'screenshot', bucket: null, captureId: c.captureId, ...flags,
      edited: false, tags: [], handOnly: null, disabled: run.status === 'closed' ? 'run-closed' : isCorrectionStale(c, fill) ? 'correction-stale' : null,
      notAlone: null,
    },
    orderKey: null,
    link: `R${c.fillId}`,
  }
}

export function fillItem(f: FillRow, run: RunRow): ViewItem {
  return {
    view: {
      key: `R${f.id}`, side: f.side, filledOn: f.filledOn, orderPrice: f.orderPrice ?? null, orderType: f.orderType ?? null, shares: f.shares,
      orderedShares: f.orderedShares ?? null, price: f.price, fee: f.fee, shot: null, badge: null,
      source: f.source === 'capture' ? 'screenshot' : f.source === 'manual' ? 'typed' : f.source === 'broker' ? 'broker' : null, bucket: f.bucketIdx, captureId: null,
      hasImage: false, imageKept: false, edited: false, tags: [], handOnly: null, disabled: run.status === 'closed' ? 'run-closed' : null, notAlone: null,
    },
    orderKey: fillEntryKey(f),
    link: null,
  }
}

/** The newest fill of each bucket (the highest id): the only one a delete may take. */
export function newestOfBuckets(fills: readonly FillRow[]): Map<number, number> {
  const newest = new Map<number, number>()
  for (const f of fills) if (f.id > (newest.get(f.bucketIdx) ?? -1)) newest.set(f.bucketIdx, f.id)
  return newest
}

/**
 * A right fill that is not the newest of its bucket cannot be deleted (`not-last`): greyed on a `booked-only` line; on an `update`, `differs` or
 * correction line it is `notAlone`, because the in-place edit that line may stand for is not refused `not-last`, only a delete is.
 */
export function markNotLast(line: ViewLine, fills: readonly FillRow[], newest: ReadonlyMap<number, number>): void {
  const right = line.right
  if (right === null || right.disabled !== null) return
  const fill = fills.find((f) => `R${f.id}` === right.key)
  if (fill === undefined || newest.get(fill.bucketIdx) === fill.id) return
  if (line.kind === 'booked-only') right.disabled = 'not-last'
  else right.notAlone = 'not-last'
}
