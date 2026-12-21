import { DomainError } from '@st/core'
import { isBrokerRow, pendingEvidence, readOf } from '../pending-evidence'
import { withRunLock } from '../run-lock'
import { parseVrFillBody, VrNotFoundError } from './booking'
import { requireOpenVrRunNow } from './closed'
import { markColumns } from './pending-dups'
import { remarkVrRows, storeSiblingMarks } from './pending-remark'
import { vrRecordOf } from './pending-review'
import { dropVrImageIfDone, type VrPendingDeps } from './pending-support'
import type { VrPendingPatch, VrPendingRow, VrRunRow } from './repo-types'

export type { VrPendingDeps, VrPendingView } from './pending-support'
export { listVrRejected, restoreVrPending, type VrRejectedView } from './pending-rejected'
export { bringBackSetAside, listSetAside, type VrSetAsideDeps, type VrSetAsideView } from './pending-set-aside'

async function loadPending(run: VrRunRow, id: number, deps: VrPendingDeps): Promise<VrPendingRow> {
  const row = await deps.repos.vrPendingRepo.get(run.id, id)
  if (!row) throw new VrNotFoundError()
  if (row.status !== 'pending') throw new DomainError('vr-not-pending')
  return row
}

export function editVrPending(run: VrRunRow, id: number, body: any, deps: VrPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const fresh = await requireOpenVrRunNow(deps.repos.vrRunRepo, run.id)
    const row = await loadPending(fresh, id, deps)
    const noFee = body?.fee === undefined || body.fee === null || body.fee === ''
    const p = parseVrFillBody(noFee ? { ...body, fee: undefined } : body, fresh.costPpm)
    // A body that carries a date is the owner's: the row's date is read from then on.
    const patch: VrPendingPatch = { side: p.side, shares: p.shares, price: p.price, fee: noFee ? null : p.fee, filledOn: p.filledOn, dateRead: true }
    if (p.orderPrice !== undefined) patch.orderPrice = p.orderPrice
    // The marks are worked out again for the edited values: an edit that fixes the misread clears the mark, one that does not stores the mark it has
    // now (the kind may change), and the rows of the capture it pairs with as twins or copies get theirs under the same lock.
    const edited: VrPendingRow = { ...row, ...patch, orderPrice: patch.orderPrice === undefined ? row.orderPrice : patch.orderPrice }
    // A broker row has no screenshot: it is in none of those rules, so nothing is worked out, and its mark columns stay null.
    const marks = isBrokerRow(row) ? null : await remarkVrRows(run.id, edited, row, deps.repos, deps.today)
    if (marks !== null) Object.assign(patch, markColumns(marks.get(id) ?? null))
    if (!(await deps.repos.vrPendingRepo.update(run.id, id, patch))) throw new DomainError('vr-not-pending')
    if (marks !== null) await storeSiblingMarks(run.id, id, marks, deps.repos)
  })
}

/** Rejects a waiting row; its read's decision and, for `keepImage`, the keep flag of the screenshot are stored in the same transaction. */
export function rejectVrPending(run: VrRunRow, id: number, deps: VrPendingDeps, keepImage = false): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadPending(run, id, deps)
    const read = readOf((await pendingEvidence('vr', [row], deps.repos)).get(id))
    if (!(await deps.repos.vrPendingRepo.reject(run.id, id, vrRecordOf(read, row, 'rejected', null, keepImage)))) throw new DomainError('vr-not-pending')
    if (row.captureId !== null) await dropVrImageIfDone(row.captureId, deps)
  })
}
