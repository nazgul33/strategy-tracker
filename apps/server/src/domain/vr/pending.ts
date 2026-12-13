import { DomainError } from '@st/core'
import { withRunLock } from '../run-lock'
import { checkNewVrFill, parseVrFillBody, VrNotFoundError } from './booking'
import { requireOpenVrRunNow } from './closed'
import { loadShownMarks, markColumns } from './pending-dups'
import { remarkVrRows, storeSiblingMarks } from './pending-remark'
import { loadUpdatedFills } from './pending-updates'
import { vrRecordOf } from './pending-review'
import { dropVrImageIfDone, pendingViews, rowPatch, type VrPendingDeps, type VrPendingView } from './pending-support'
import type { DecisionRecord } from '../vision-records-types'
import { VrPendingChangedError, type VrPendingPatch, type VrPendingRow, type VrRunRow } from './repo-types'

export type { VrPendingDeps, VrPendingView } from './pending-support'
export { listVrRejected, restoreVrPending, type VrRejectedView } from './pending-rejected'
export { bringBackSetAside, listSetAside, type VrSetAsideDeps, type VrSetAsideView } from './pending-set-aside'
export { confirmAllVrPending, previewVrConfirmAll, type VrConfirmAllDeps, type VrConfirmAllPreview, type VrConfirmAllResult, type VrConfirmAllSeen } from './pending-all'

async function loadPending(run: VrRunRow, id: number, deps: VrPendingDeps): Promise<VrPendingRow> {
  const row = await deps.repos.vrPendingRepo.get(run.id, id)
  if (!row) throw new VrNotFoundError()
  if (row.status !== 'pending') throw new DomainError('vr-not-pending')
  return row
}

export async function listVrPending(run: VrRunRow, deps: VrPendingDeps): Promise<VrPendingView[]> {
  return pendingViews(run.id, await deps.repos.vrPendingRepo.listForRun(run.id, 'pending'), deps)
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
    const marks = await remarkVrRows(run.id, edited, row, deps.repos, deps.today)
    Object.assign(patch, markColumns(marks.get(id) ?? null))
    if (!(await deps.repos.vrPendingRepo.update(run.id, id, patch))) throw new DomainError('vr-not-pending')
    await storeSiblingMarks(run.id, id, marks, deps.repos)
  })
}

const sameCapture = async (runId: number, row: VrPendingRow, deps: VrPendingDeps) =>
  (await deps.repos.vrPendingRepo.listForRun(runId, 'pending')).filter((r) => r.captureId === row.captureId)

/** Books the row and deletes the fill it updates in one transaction, with the row's record, and answers the new fill's id. A row not waiting any more, or a fill gone since, is `vr-pending-changed`. */
async function confirmReplacing(run: VrRunRow, row: VrPendingRow, patch: ReturnType<typeof rowPatch>, deleteFillId: number, record: DecisionRecord, deps: VrPendingDeps): Promise<number> {
  try {
    return (await deps.repos.vrPendingRepo.confirmReplacing({ runId: run.id, rowIds: [row.id], deleteFillIds: [deleteFillId], fills: [{ runId: run.id, ...patch }], records: [record] }))[0]!
  } catch (e) {
    if (e instanceof VrPendingChangedError) throw new DomainError('vr-pending-changed')
    throw e
  }
}

/**
 * `seen` is what the owner saw: a row shown unmarked that is marked now (or the reverse) is `vr-pending-changed`, and nothing is written. The decision
 * of the row's read, built from the fill as booked, and for `keepImage` the keep flag of the screenshot are stored in the same transaction as the
 * booking, so a refused confirm keeps nothing and records nothing.
 */
export function confirmVrPending(run: VrRunRow, id: number, deps: VrPendingDeps, seen?: { marked: boolean }, keepImage = false): Promise<number> {
  return withRunLock(run.id, async () => {
    const fresh = await requireOpenVrRunNow(deps.repos.vrRunRepo, run.id)
    const row = await loadPending(fresh, id, deps)
    if (seen !== undefined) {
      const marks = await loadShownMarks(run.id, [row], deps.repos, deps.today)
      const marked = (marks.get(row.id) ?? null) !== null
      if (marked !== seen.marked) throw new DomainError('vr-pending-changed')
    }
    // The row passes the format checks of a typed fill, and the fill keeps its order price and identity: the same patch Confirm all books.
    const patch = rowPatch(row, fresh.costPpm)
    const updated = (await loadUpdatedFills(run.id, await sameCapture(run.id, row, deps), deps.repos)).get(row.id)
    await checkNewVrFill(fresh, patch, deps, updated?.id)
    const read = (await deps.repos.captureReadRepo.forPending('vr', [id])).get(id)
    const record = vrRecordOf(read, row, 'confirmed', patch, keepImage)
    const fillId = updated === undefined ? await deps.repos.vrPendingRepo.confirm(run.id, id, { runId: run.id, ...patch }, record) : await confirmReplacing(fresh, row, patch, updated.id, record, deps)
    if (fillId === null) throw new DomainError('vr-not-pending')
    await dropVrImageIfDone(row.captureId, deps)
    return fillId
  })
}

/** Rejects a waiting row; its read's decision and, for `keepImage`, the keep flag of the screenshot are stored in the same transaction. */
export function rejectVrPending(run: VrRunRow, id: number, deps: VrPendingDeps, keepImage = false): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadPending(run, id, deps)
    const read = (await deps.repos.captureReadRepo.forPending('vr', [id])).get(id)
    if (!(await deps.repos.vrPendingRepo.reject(run.id, id, vrRecordOf(read, row, 'rejected', null, keepImage)))) throw new DomainError('vr-not-pending')
    await dropVrImageIfDone(row.captureId, deps)
  })
}
