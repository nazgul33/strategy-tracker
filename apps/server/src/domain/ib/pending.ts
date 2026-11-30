import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { IbAssumedOutcome } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { bookIbFillLocked, IbNotFoundError, parseIbFill } from './booking'
import { loadDaysExpected } from './pending-days'
import { currentMarks } from './pending-dups'
import { labelRows, looseMarks, type IbLabelled, type IbPendingLabel } from './pending-labels'
import type { IbFillRow, IbPendingRow, IbRepos, IbRunRow } from './repo-types'
import type { IbReadDeps } from './runs'

export interface IbPendingDeps extends IbReadDeps {
  repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibPendingRepo'> & {
    captureImageRepo: { deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>> }
  }
}

export interface IbPendingView extends Omit<IbPendingRow, 'runId' | 'status'> {
  /** The stored mark, or failing that the one computed now against the fills booked since the row arrived: the price of the fill it may duplicate. Never stored. */
  dupPrice: bigint | null
  dateAfterToday: boolean
  hasImage: boolean
  label: IbPendingLabel
  /** The order the row matches (as-expected, differs) or that a booked fill answers (already-booked): what was sent, and what the close implied for it. */
  order: { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; outcome: IbAssumedOutcome; fillPrice: bigint | null } | null
}

/** A waiting row may be dated after today (it then cannot be confirmed), so an edit reads its date for the format only. */
const ANY_DAY = '9999-12-31'

export async function loadIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<IbPendingRow> {
  const row = await deps.repos.ibPendingRepo.get(run.id, id)
  if (!row) throw new IbNotFoundError()
  if (row.status !== 'pending') throw new DomainError('ib-not-pending')
  return row
}

/** Deletes the screenshot of a capture once none of its rows waits. The decision is committed already, so any failure here is only logged: the screenshot sweep removes an orphan at the next start. */
export async function dropImageIfDone(captureId: number, deps: IbPendingDeps): Promise<void> {
  try {
    if (await deps.repos.ibPendingRepo.hasPendingForCapture(captureId)) return
    await deps.repos.captureImageRepo.deleteFor(captureId)
  } catch (e) {
    console.error('capture image delete failed:', captureId, String(e))
  }
}

/**
 * The labels of the waiting rows together, by row id, as the list and the intake count them: against the day's orders and the fills booked for
 * those days. `loose` is the marks the booked fills the app cannot tie to one order give (`looseMarks`). The orders are read once for both.
 */
async function labelWaiting(
  run: IbRunRow, rows: IbPendingRow[], fills: readonly IbFillRow[], deps: IbPendingDeps,
): Promise<{ labelled: Map<number, IbLabelled>; loose: Map<number, bigint> }> {
  const days = await loadDaysExpected(run, rows.map((r) => r.filledOn), deps.repos)
  return { labelled: labelRows(rows, days, fills), loose: looseMarks(rows, days, fills) }
}

/** The run's booked fills of the days the rows are dated. */
async function bookedOn(run: IbRunRow, rows: readonly IbPendingRow[], deps: IbPendingDeps): Promise<IbFillRow[]> {
  const dates = new Set(rows.map((r) => r.filledOn))
  return (await deps.repos.ibFillRepo.listForRun(run.id)).filter((f) => dates.has(f.filledOn))
}

/**
 * The waiting rows by day then id, labelled together so the labels are the ones the intake counted. The view's `dupPrice` is the stored mark or,
 * failing that, the one the intake's rule gives now against the fills booked since the row arrived (`currentMarks`); it is computed on every list and never stored.
 */
export async function listIbPending(run: IbRunRow, deps: IbPendingDeps): Promise<IbPendingView[]> {
  const rows = await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')
  const booked = await bookedOn(run, rows, deps)
  const [withImage, labels] = await Promise.all([
    deps.repos.captureImageRepo.existingIds([...new Set(rows.map((r) => r.captureId))]),
    labelWaiting(run, rows, booked, deps),
  ])
  const { labelled, loose } = labels
  const marks = currentMarks(run.ticker, rows, booked, deps.now.today)
  return rows.map((r) => {
    const { label, row } = labelled.get(r.id)!
    return {
      id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
      dateAfterToday: r.filledOn > deps.now.today, dupPrice: r.dupPrice ?? marks.get(r.id) ?? loose.get(r.id) ?? null, orderPrice: r.orderPrice, hasImage: withImage.has(r.captureId), createdAt: r.createdAt,
      label,
      order: row === null ? null : {
        side: row.order.side, type: row.order.type, kind: row.order.kind, price: row.order.price, shares: row.order.shares, outcome: row.outcome, fillPrice: row.fillPrice,
      },
    }
  })
}

export function editIbPending(run: IbRunRow, id: number, body: unknown, deps: IbPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    await loadIbPending(run, id, deps)
    const b: any = body !== null && typeof body === 'object' ? body : {}
    const noFee = b.fee === undefined || b.fee === null || b.fee === ''
    // A waiting row has no order kind: the body's is not read.
    const p = parseIbFill({ ...b, fee: noFee ? undefined : b.fee, orderKind: undefined }, ANY_DAY)
    const patch = { side: p.side, shares: p.shares, price: p.price, fee: noFee ? null : p.fee, filledOn: p.filledOn }
    if (!(await deps.repos.ibPendingRepo.update(run.id, id, patch))) throw new DomainError('ib-not-pending')
  })
}

/**
 * Books a waiting row as a fill with source `capture`, the kind of the order it matches (none when it matches no order) and its order price.
 * One hold of the run lock: the row is read as waiting, the fill passes every check of a typed fill, and the row flips with the fill's store in
 * one transaction (`ibPendingRepo.confirm`). Nothing is written when a check refuses.
 */
export async function confirmIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<number> {
  const { fillId, captureId } = await withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    const waiting = await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')
    const kind = (await labelWaiting(run, waiting, await bookedOn(run, waiting, deps), deps)).labelled.get(id)?.row?.order.kind
    // The row is read as a typed fill: a price of 0 or a fee beyond the INT range is refused with the typed fill's code.
    const body = {
      side: row.side, shares: row.shares, price: formatUsd(row.price), filledOn: row.filledOn,
      ...(row.fee === null ? {} : { fee: formatUsd(BigInt(row.fee) * 100n) }),
      ...(kind === undefined ? {} : { orderKind: kind }),
    }
    const fillId = await bookIbFillLocked(run, body, {
      source: 'capture', orderPrice: row.orderPrice, store: (fill) => deps.repos.ibPendingRepo.confirm(run.id, id, fill),
    }, deps)
    if (fillId === null) throw new DomainError('ib-not-pending')
    return { fillId, captureId: row.captureId }
  })
  await dropImageIfDone(captureId, deps)
  return fillId
}

export interface IbConfirmAllResult {
  confirmed: number
  refused: { id: number; error: string }[]
  skippedDuplicates: number
  skippedUndated: number
  skippedLabel: number
}

/** Within a day: the fills that answer a limit order first (the take-profit is counted before the close fills), then buys, then sells. */
const rankOf = (r: IbPendingView): number => (r.order?.type === 'limit' ? 0 : r.side === 'buy' ? 1 : 2)

/**
 * Books the waiting rows that need no second look: labelled as expected, not marked as a possible duplicate, dated from the screenshot.
 * Which rows go in, and in which order (by day, then `rankOf`, then id), is decided once from the list read at the start; each row then
 * goes through `confirmIbPending` with its own hold of the lock. A refusal is listed with its code and the rest goes on.
 */
export async function confirmAllIbPending(run: IbRunRow, deps: IbPendingDeps): Promise<IbConfirmAllResult> {
  const rows = await listIbPending(run, deps)
  const marked = rows.filter((r) => r.dupPrice !== null)
  const unmarked = rows.filter((r) => r.dupPrice === null)
  const undated = unmarked.filter((r) => !r.dateRead)
  const dated = unmarked.filter((r) => r.dateRead)
  const attempt = dated.filter((r) => r.label === 'as-expected')
    .sort((a, b) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : 0) || rankOf(a) - rankOf(b) || a.id - b.id)
  const result: IbConfirmAllResult = {
    confirmed: 0, refused: [], skippedDuplicates: marked.length, skippedUndated: undated.length, skippedLabel: dated.length - attempt.length,
  }
  for (const r of attempt) {
    try {
      await confirmIbPending(run, r.id, deps)
      result.confirmed++
    } catch (e) {
      if (e instanceof DomainError) result.refused.push({ id: r.id, error: e.kind })
      else if (e instanceof IbNotFoundError) result.refused.push({ id: r.id, error: 'ib-not-pending' })
      else throw e
    }
  }
  return result
}

export function rejectIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    if (!(await deps.repos.ibPendingRepo.reject(run.id, id))) throw new DomainError('ib-not-pending')
    await dropImageIfDone(row.captureId, deps)
  })
}
