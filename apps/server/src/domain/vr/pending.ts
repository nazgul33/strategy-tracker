import { DomainError, type ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { SplitHoldRepos } from '../run-split-hold'
import { withRunLock } from '../run-lock'
import { checkNewVrFill, parseVrFillBody, VrNotFoundError } from './booking'
import { requireOpenVrRun, requireOpenVrRunNow } from './closed'
import { parseOrderPriceField } from './order-price-field'
import { loadShownMarks } from './pending-dups'
import type { VrPendingPatch, VrPendingRow, VrRepos, VrRunRow } from './repo-types'

export interface VrPendingDeps {
  repos: Pick<VrRepos, 'vrRunRepo' | 'vrPendingRepo' | 'vrFillRepo' | 'vrCashRepo'> & SplitHoldRepos & {
    captureImageRepo: { deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>> }
  }
  today: ISODate
}

export interface VrPendingView extends Omit<VrPendingRow, 'runId' | 'status' | 'orderType' | 'orderedShares' | 'orderTime'> { dateAfterToday: boolean; hasImage: boolean }

export interface VrConfirmAllResult { confirmed: number; refused: { id: number; error: string }[]; skippedDuplicates: number; skippedUndated: number }

async function loadPending(run: VrRunRow, id: number, deps: VrPendingDeps): Promise<VrPendingRow> {
  const row = await deps.repos.vrPendingRepo.get(run.id, id)
  if (!row) throw new VrNotFoundError()
  if (row.status !== 'pending') throw new DomainError('vr-not-pending')
  return row
}

// The decision is committed already, so any failure here is only logged: the screenshot sweep removes an orphan at the next start.
async function dropImageIfDone(captureId: number, deps: VrPendingDeps): Promise<void> {
  try {
    if (await deps.repos.vrPendingRepo.hasPendingForCapture(captureId)) return
    await deps.repos.captureImageRepo.deleteFor(captureId)
  } catch (e) {
    console.error('capture image delete failed:', captureId, String(e))
  }
}

/** `dupPrice` is the mark shown now: the stored one, else a match against the fills booked since. */
export async function listVrPending(run: VrRunRow, deps: VrPendingDeps): Promise<VrPendingView[]> {
  const rows = await deps.repos.vrPendingRepo.listForRun(run.id, 'pending')
  const [withImage, marks] = await Promise.all([
    deps.repos.captureImageRepo.existingIds([...new Set(rows.map((r) => r.captureId))]),
    loadShownMarks(run.id, rows, deps.repos, deps.today),
  ])
  return rows.map((r) => ({
    id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
    dateAfterToday: r.filledOn > deps.today, dupPrice: marks.get(r.id) ?? null, orderPrice: r.orderPrice, hasImage: withImage.has(r.captureId), createdAt: r.createdAt,
  }))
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
    const fillId = await deps.repos.vrPendingRepo.confirm(run.id, id, { runId: run.id, ...patch, source: 'capture', orderPrice: row.orderPrice })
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

/** Rows that may duplicate an entry, and rows whose date was only guessed, stay waiting; the rest go in buys first, so a same-day buy and sell both book. The lock is taken per row. */
export async function confirmAllVrPending(run: VrRunRow, deps: VrPendingDeps): Promise<VrConfirmAllResult> {
  requireOpenVrRun(run)
  const rows = await deps.repos.vrPendingRepo.listForRun(run.id, 'pending')
  const notDuplicate = rows.filter((r) => r.dupPrice === null)
  const result: VrConfirmAllResult = { confirmed: 0, refused: [], skippedDuplicates: rows.length - notDuplicate.length, skippedUndated: notDuplicate.filter((r) => !r.dateRead).length }
  const side = (r: VrPendingRow) => (r.side === 'buy' ? 0 : 1)
  const order = notDuplicate.filter((r) => r.dateRead)
    .sort((a, b) => side(a) - side(b) || (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : 0) || a.id - b.id)
  for (const r of order) {
    try {
      await confirmVrPending(run, r.id, deps)
      result.confirmed++
    } catch (e) {
      // A close that landed mid-press ends it: the rows booked before stay booked, as for any other error that is not a refusal of one row.
      if (e instanceof DomainError && e.kind === 'run-closed') throw e
      if (e instanceof DomainError) result.refused.push({ id: r.id, error: e.kind })
      else if (e instanceof VrNotFoundError) result.refused.push({ id: r.id, error: 'vr-not-pending' })
      else throw e
    }
  }
  return result
}
