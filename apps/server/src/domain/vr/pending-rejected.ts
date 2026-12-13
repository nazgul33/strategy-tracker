import { DomainError, type ISODate } from '@st/core'
import { withRunLock } from '../run-lock'
import { VrNotFoundError } from './booking'
import { requireOpenVrRunNow } from './closed'
import { markColumns } from './pending-dups'
import { remarkVrRows, storeSiblingMarks } from './pending-remark'
import type { VrPendingRow, VrRepos, VrRunRow } from './repo-types'

export interface VrRejectedDeps { repos: Pick<VrRepos, 'vrRunRepo' | 'vrCycleRepo' | 'vrPendingRepo'> }
export interface VrRestoreDeps { repos: Pick<VrRepos, 'vrRunRepo' | 'vrFillRepo' | 'vrPendingRepo'>; today: ISODate }

/** A rejected row as the Pending tab's Rejected list shows it: no mark, no screenshot (the image is gone once the last waiting row of its capture was decided). */
export type VrRejectedView = Omit<VrPendingRow, 'runId' | 'captureId' | 'status' | 'dupPrice' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice' | 'orderType' | 'orderedShares' | 'orderTime'>

/** The run's rejected rows, newest first: the current cycle's (dated on or after its start day, or taken in on or after it), or with no cycle the last 50. */
export async function listVrRejected(run: VrRunRow, deps: VrRejectedDeps): Promise<VrRejectedView[]> {
  const cycle = await deps.repos.vrCycleRepo.latest(run.id)
  const rows = await deps.repos.vrPendingRepo.listRejected(run.id, cycle?.startDate ?? null)
  return rows.map((r) => ({
    id: r.id, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead, orderPrice: r.orderPrice, createdAt: r.createdAt,
  }))
}

/**
 * Rejected back to waiting: the row holds the next cycle step again, and its mark is worked out again as an edit does (`remarkVrRows`, stored under
 * the lock, with those of its capture's waiting rows it pairs with): the entries it cited may be gone, booked or rejected since. A closed run refuses it.
 */
export function restoreVrPending(run: VrRunRow, id: number, deps: VrRestoreDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    await requireOpenVrRunNow(deps.repos.vrRunRepo, run.id)
    const row = await deps.repos.vrPendingRepo.get(run.id, id)
    if (!row) throw new VrNotFoundError()
    if (row.status !== 'rejected') throw new DomainError('vr-not-rejected')
    const marks = await remarkVrRows(run.id, { ...row, status: 'pending' }, row, deps.repos, deps.today)
    if (!(await deps.repos.vrPendingRepo.restore(run.id, id))) throw new DomainError('vr-not-rejected')
    const { side, shares, price, fee, filledOn } = row
    await deps.repos.vrPendingRepo.update(run.id, id, { side, shares, price, fee, filledOn, ...markColumns(marks.get(id) ?? null) })
    await storeSiblingMarks(run.id, id, marks, deps.repos)
  })
}
