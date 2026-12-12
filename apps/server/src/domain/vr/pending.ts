import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import { withRunLock } from '../run-lock'
import { checkNewVrFill, parseVrFillBody, VrNotFoundError } from './booking'
import { requireOpenVrRunNow } from './closed'
import { parseOrderPriceField } from './order-price-field'
import { loadShownMarks } from './pending-dups'
import { dropImageIfDone, pendingViews, type VrPendingDeps, type VrPendingView } from './pending-support'
import type { VrPendingPatch, VrPendingRow, VrRunRow } from './repo-types'

export type { VrPendingDeps, VrPendingView } from './pending-support'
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
    await loadPending(fresh, id, deps)
    const noFee = body?.fee === undefined || body.fee === null || body.fee === ''
    const p = parseVrFillBody(noFee ? { ...body, fee: undefined } : body, fresh.costPpm)
    const orderPrice = parseOrderPriceField(body?.orderPrice)
    // A body that carries a date is the owner's: the row's date is read from then on.
    const patch: VrPendingPatch = { side: p.side, shares: p.shares, price: p.price, fee: noFee ? null : p.fee, filledOn: p.filledOn, dateRead: true }
    if (orderPrice !== undefined) patch.orderPrice = orderPrice
    if (!(await deps.repos.vrPendingRepo.update(run.id, id, patch))) throw new DomainError('vr-not-pending')
  })
}

/** `seen` is what the owner saw: a row shown unmarked that is marked now (or the reverse) is `vr-pending-changed`, and nothing is written. */
export function confirmVrPending(run: VrRunRow, id: number, deps: VrPendingDeps, seen?: { marked: boolean }): Promise<number> {
  return withRunLock(run.id, async () => {
    const fresh = await requireOpenVrRunNow(deps.repos.vrRunRepo, run.id)
    const row = await loadPending(fresh, id, deps)
    if (seen !== undefined) {
      const marks = await loadShownMarks(run.id, [row], deps.repos, deps.today)
      const marked = (marks.get(row.id) ?? null) !== null
      if (marked !== seen.marked) throw new DomainError('vr-pending-changed')
    }
    // The row passes the format checks of a typed fill: the read may be a price of 0 or a fee beyond the INT range.
    const patch = parseVrFillBody({
      side: row.side, shares: row.shares, price: formatUsd(row.price), fee: row.fee === null ? undefined : formatUsd(BigInt(row.fee) * 100n), filledOn: row.filledOn,
    }, fresh.costPpm)
    await checkNewVrFill(fresh, patch, deps)
    const fillId = await deps.repos.vrPendingRepo.confirm(run.id, id, { runId: run.id, ...patch, source: 'capture', orderPrice: row.orderPrice,
      orderType: row.orderType, orderedShares: row.orderedShares, orderTime: row.orderTime })
    if (fillId === null) throw new DomainError('vr-not-pending')
    await dropImageIfDone(row.captureId, deps)
    return fillId
  })
}

export function rejectVrPending(run: VrRunRow, id: number, deps: VrPendingDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const row = await loadPending(run, id, deps)
    if (!(await deps.repos.vrPendingRepo.reject(run.id, id))) throw new DomainError('vr-not-pending')
    await dropImageIfDone(row.captureId, deps)
  })
}
