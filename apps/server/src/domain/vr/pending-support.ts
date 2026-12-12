import type { ISODate } from '@st/core'
import type { SplitHoldRepos } from '../run-split-hold'
import { loadShownMarks } from './pending-dups'
import type { VrPendingRow, VrRepos } from './repo-types'

export interface VrPendingDeps {
  repos: Pick<VrRepos, 'vrRunRepo' | 'vrPendingRepo' | 'vrFillRepo' | 'vrCashRepo'> & SplitHoldRepos & {
    captureImageRepo: { deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>> }
  }
  today: ISODate
}

export interface VrPendingView extends Omit<VrPendingRow, 'runId' | 'status' | 'orderType' | 'orderedShares' | 'orderTime'> { dateAfterToday: boolean; hasImage: boolean }

// The decision is committed already, so any failure here is only logged: the screenshot sweep removes an orphan at the next start.
export async function dropImageIfDone(captureId: number, deps: VrPendingDeps): Promise<void> {
  try {
    if (await deps.repos.vrPendingRepo.hasPendingForCapture(captureId)) return
    await deps.repos.captureImageRepo.deleteFor(captureId)
  } catch (e) {
    console.error('capture image delete failed:', captureId, String(e))
  }
}

/** `dupPrice` is the mark shown now: the stored one, else a match against the fills booked since. */
export async function pendingViews(runId: number, rows: readonly VrPendingRow[], deps: VrPendingDeps): Promise<VrPendingView[]> {
  const [withImage, marks] = await Promise.all([
    deps.repos.captureImageRepo.existingIds([...new Set(rows.map((r) => r.captureId))]),
    loadShownMarks(runId, rows, deps.repos, deps.today),
  ])
  return rows.map((r) => ({
    id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
    dateAfterToday: r.filledOn > deps.today, dupPrice: marks.get(r.id) ?? null, orderPrice: r.orderPrice, hasImage: withImage.has(r.captureId), createdAt: r.createdAt,
  }))
}
