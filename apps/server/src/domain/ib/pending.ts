import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import { withRunLock } from '../run-lock'
import { IbNotFoundError, parseIbFill } from './booking'
import type { IbPendingDeps } from './pending-list'
import { recordOf } from './pending-review'
import { pendingEvidence, readOf } from '../pending-evidence'
import { dropImageIfDone, imageRuleDeps } from '../vision-records'
import type { IbPendingRow, IbRunRow } from './repo-types'

export type { IbPendingDeps, IbPendingView } from './pending-list'

/** A waiting row may be dated after today (it then cannot be confirmed), so an edit reads its date for the format only. */
const ANY_DAY = '9999-12-31'

export async function loadIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<IbPendingRow> {
  const row = await deps.repos.ibPendingRepo.get(run.id, id)
  if (!row) throw new IbNotFoundError()
  if (row.status !== 'pending') throw new DomainError('ib-not-pending')
  return row
}

/**
 * Deletes the screenshot of a capture once the image rule allows it (`dropImageIfDone`: no row of it waits, no set-aside read of it is listed, it is
 * neither kept nor a marked sample). Calls, reads and decisions stay. The decision is committed already, so any failure here is only logged.
 */
export const dropIbImageIfDone = (captureId: number, deps: IbPendingDeps): Promise<void> =>
  dropImageIfDone(captureId, imageRuleDeps(deps.repos, deps.now.today, (id) => deps.repos.ibPendingRepo.hasPendingForCapture(id)))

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
 * A waiting row read as a typed fill, for the press: a price of 0 or a fee beyond the INT range is refused
 * with the typed fill's code. `kind` is the row's `bookKind`: the kind the owner saved on it, else the kind of the order it matches, none when it has neither.
 */
export const confirmBody = (row: Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>, kind: string | undefined) => ({
  side: row.side, shares: row.shares, price: formatUsd(row.price), filledOn: row.filledOn,
  ...(row.fee === null ? {} : { fee: formatUsd(BigInt(row.fee) * 100n) }),
  ...(kind === undefined ? {} : { orderKind: kind }),
})

/** Whether a decision's body asks to keep the screenshot: only `keepImage: true` does; no body, or any other value, does not. */
export const parseKeepImage = (body: unknown): boolean =>
  body !== null && typeof body === 'object' && (body as { keepImage?: unknown }).keepImage === true

export function rejectIbPending(run: IbRunRow, id: number, deps: IbPendingDeps, keepImage = false): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadIbPending(run, id, deps)
    const read = readOf((await pendingEvidence('ib', [row], deps.repos)).get(id))
    if (!(await deps.repos.ibPendingRepo.reject(run.id, id, { record: recordOf(read, row, 'rejected', null, keepImage) }))) throw new DomainError('ib-not-pending')
    if (row.captureId !== null) await dropIbImageIfDone(row.captureId, deps)
  })
}
