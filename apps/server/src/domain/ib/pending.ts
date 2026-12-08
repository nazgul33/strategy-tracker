import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import { withRunLock } from '../run-lock'
import { bookIbFillLocked, IbNotFoundError, parseIbFill } from './booking'
import { beginWrite } from './entry'
import { listIbPendingPlaced, type IbPendingDeps } from './pending-list'
import { reviewOf } from './pending-review'
import { IB_PENDING_LABELS, type IbPendingLabel } from './pending-labels'
import type { IbPendingRow, IbRunRow } from './repo-types'
import type { IbWriteAccept } from './write-errors'

export { listIbPending, listIbPendingDays, type IbPendingDeps, type IbPendingView } from './pending-list'

/** A waiting row may be dated after today (it then cannot be confirmed), so an edit reads its date for the format only. */
const ANY_DAY = '9999-12-31'

export async function loadIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<IbPendingRow> {
  const row = await deps.repos.ibPendingRepo.get(run.id, id)
  if (!row) throw new IbNotFoundError()
  if (row.status !== 'pending') throw new DomainError('ib-not-pending')
  return row
}

/**
 * Deletes the screenshot of a capture, with the records of its decisions, once none of its rows waits and the owner did not keep it. A kept
 * screenshot is never deleted here. The decision is committed already, so any failure here is only logged: the screenshot sweep removes an orphan
 * at the next start.
 */
export async function dropImageIfDone(captureId: number, deps: IbPendingDeps): Promise<void> {
  try {
    if (await deps.repos.ibPendingRepo.hasPendingForCapture(captureId)) return
    if (await deps.repos.captureImageRepo.isKept(captureId)) return
    await deps.repos.ibVisionReviewRepo.deleteFor(captureId)
    await deps.repos.captureImageRepo.deleteFor(captureId)
  } catch (e) {
    console.error('capture image delete failed:', captureId, String(e))
  }
}

export function editIbPending(run: IbRunRow, id: number, body: unknown, deps: IbPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    await loadIbPending(run, id, deps)
    const b: any = body !== null && typeof body === 'object' ? body : {}
    const noFee = b.fee === undefined || b.fee === null || b.fee === ''
    // The order kind is the typed fill's (absent or null stores null); a waiting row has no place, so the box is not read.
    const p = parseIbFill({ ...b, fee: noFee ? undefined : b.fee, afterClose: undefined }, ANY_DAY)
    const patch = { side: p.side, shares: p.shares, price: p.price, fee: noFee ? null : p.fee, filledOn: p.filledOn, orderKind: p.orderKind }
    if (!(await deps.repos.ibPendingRepo.update(run.id, id, patch))) throw new DomainError('ib-not-pending')
  })
}

/**
 * A waiting row read as a typed fill, for the single confirm and for "Confirm all" alike: a price of 0 or a fee beyond the INT range is refused
 * with the typed fill's code. `kind` is the row's `bookKind`: the kind the owner saved on it, else the kind of the order it matches, none when it has neither.
 */
export const confirmBody = (row: Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>, kind: string | undefined) => ({
  side: row.side, shares: row.shares, price: formatUsd(row.price), filledOn: row.filledOn,
  ...(row.fee === null ? {} : { fee: formatUsd(BigInt(row.fee) * 100n) }),
  ...(kind === undefined ? {} : { orderKind: kind }),
})

/** What the page showed of a waiting row when the owner pressed Confirm: its label, the kind of the order it matched, and whether it was a possible duplicate. */
export interface IbSeen { label: IbPendingLabel; kind: string | null; marked: boolean }

/** The `seen` of a confirm's body: `invalid-body` when there is none or it is not an object of that shape. */
export function parseSeen(body: unknown): IbSeen {
  const raw = body !== null && typeof body === 'object' ? (body as { seen?: unknown }).seen : undefined
  if (raw === undefined) throw new DomainError('invalid-body')
  const s = raw as Partial<Record<keyof IbSeen, unknown>> | null
  if (s === null || typeof s !== 'object' || !IB_PENDING_LABELS.includes(s.label as IbPendingLabel) || !(s.kind === null || typeof s.kind === 'string') || typeof s.marked !== 'boolean') {
    throw new DomainError('invalid-body')
  }
  return { label: s.label as IbPendingLabel, kind: s.kind, marked: s.marked }
}

/** Whether a decision's body asks to keep the screenshot: only `keepImage: true` does; no body, or any other value, does not. */
export const parseKeepImage = (body: unknown): boolean =>
  body !== null && typeof body === 'object' && (body as { keepImage?: unknown }).keepImage === true

/**
 * Books a waiting row as a fill with source `capture`, its `bookKind` (the kind the owner saved on it, else the kind of the order it matches, else
 * none) and its order price.
 * One hold of the run lock: the row is read as waiting, the run is read once (`beginWrite`, which opens the next cycle first), the fill passes every
 * check of a typed fill, and the row flips with the fill's store in one transaction (`ibPendingRepo.confirm`). Nothing is written when a check refuses. When the row's label, book kind or possible-duplicate
 * mark, worked out again under the lock, is not what `seen` says, the answer is `ib-pending-changed` and nothing is written.
 * The frozen record of the decision, built from the fill as booked, and for `keepImage` the keep flag of the screenshot are stored in that same
 * transaction, so a refused confirm keeps nothing and records nothing.
 */
export async function confirmIbPending(
  run: IbRunRow, id: number, deps: IbPendingDeps, seen: IbSeen, keepImage = false, accept?: Pick<IbWriteAccept, 'acceptCycleEnd' | 'acceptEarlyLoss'>,
): Promise<number> {
  const { fillId, captureId } = await withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    // The run is read once, with the next cycle opened as the write below would open it: the list and the booking stand on the same parts.
    const read = await beginWrite(run, deps)
    const found = (await listIbPendingPlaced(run, deps, [row.filledOn], read.parts)).find((r) => r.view.id === id)
    const view = found?.view
    if (view?.label !== seen.label || view.bookKind !== seen.kind || (view.dupPrice !== null) !== seen.marked) {
      throw new DomainError('ib-pending-changed')
    }
    // The judged place belongs to the matched order: a saved kind of another order gets the typed rule's place.
    const judged = view.bookKind === (view.order?.kind ?? null) ? found?.judged : undefined
    const fillId = await bookIbFillLocked(run, confirmBody(row, view.bookKind ?? undefined), {
      source: 'capture', orderPrice: row.orderPrice, judged, refuseEarlyLoss: true, ...accept,
      store: (fill, closing) => deps.repos.ibPendingRepo.confirm(run.id, id, fill, { review: reviewOf(row, run.ticker, 'confirmed', fill), keep: keepImage, closing }),
    }, deps, read)
    if (fillId === null) throw new DomainError('ib-not-pending')
    return { fillId, captureId: row.captureId }
  })
  await dropImageIfDone(captureId, deps)
  return fillId
}

export function rejectIbPending(run: IbRunRow, id: number, deps: IbPendingDeps, keepImage = false): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    if (!(await deps.repos.ibPendingRepo.reject(run.id, id, { review: reviewOf(row, run.ticker, 'rejected', null), keep: keepImage }))) throw new DomainError('ib-not-pending')
    await dropImageIfDone(row.captureId, deps)
  })
}
