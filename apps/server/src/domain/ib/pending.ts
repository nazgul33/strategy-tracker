import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import { withRunLock } from '../run-lock'
import { bookIbFillLocked, IbNotFoundError, parseIbFill } from './booking'
import { listIbPendingDays, type IbPendingDeps } from './pending-list'
import type { IbPendingRow, IbRunRow } from './repo-types'

export { listIbPending, listIbPendingDays, type IbPendingDeps, type IbPendingView } from './pending-list'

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
 * A waiting row read as a typed fill, for the single confirm and for "Confirm all" alike: a price of 0 or a fee beyond the INT range is refused
 * with the typed fill's code. `kind` is the kind of the order the row matches, none when it matches no order.
 */
export const confirmBody = (row: Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>, kind: string | undefined) => ({
  side: row.side, shares: row.shares, price: formatUsd(row.price), filledOn: row.filledOn,
  ...(row.fee === null ? {} : { fee: formatUsd(BigInt(row.fee) * 100n) }),
  ...(kind === undefined ? {} : { orderKind: kind }),
})

/**
 * Books a waiting row as a fill with source `capture`, the kind of the order it matches (none when it matches no order) and its order price.
 * One hold of the run lock: the row is read as waiting, the fill passes every check of a typed fill, and the row flips with the fill's store in
 * one transaction (`ibPendingRepo.confirm`). Nothing is written when a check refuses.
 */
export async function confirmIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<number> {
  const { fillId, captureId } = await withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    const kind = (await listIbPendingDays(run, deps, [row.filledOn])).find((r) => r.id === id)?.order?.kind
    const fillId = await bookIbFillLocked(run, confirmBody(row, kind), {
      source: 'capture', orderPrice: row.orderPrice, store: (fill) => deps.repos.ibPendingRepo.confirm(run.id, id, fill),
    }, deps)
    if (fillId === null) throw new DomainError('ib-not-pending')
    return { fillId, captureId: row.captureId }
  })
  await dropImageIfDone(captureId, deps)
  return fillId
}

export function rejectIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    if (!(await deps.repos.ibPendingRepo.reject(run.id, id))) throw new DomainError('ib-not-pending')
    await dropImageIfDone(row.captureId, deps)
  })
}
