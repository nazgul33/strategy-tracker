import type { ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { SplitHoldRepos } from '../run-split-hold'
import { parseVrFillBody } from './booking'
import { loadShownMarks, type VrShownMark } from './pending-dups'
import { loadUpdatedFills, type VrUpdatedFill } from './pending-updates'
import type { NewVrFill, VrPendingRow, VrRepos } from './repo-types'

export interface VrPendingDeps {
  repos: Pick<VrRepos, 'vrRunRepo' | 'vrPendingRepo' | 'vrFillRepo' | 'vrCashRepo' | 'vrCaptureShownRepo'> & SplitHoldRepos & {
    captureImageRepo: { deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>> }
  }
  today: ISODate
}

export interface VrPendingView extends Omit<VrPendingRow, 'runId' | 'status' | 'orderType' | 'orderedShares' | 'orderTime' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'> {
  dateAfterToday: boolean; hasImage: boolean
  /** What the mark cites (its `price` is `dupPrice`); null without a mark. A row stored before kinds were kept has a null kind, day, shares and order price. */
  dupOf: VrShownMark | null
  /** The booked fill this row updates (more of the same order executed): a single Confirm replaces it. */
  updatesFill: VrUpdatedFill | null
}

/**
 * The fill a waiting row books, without its run: the row passes the format checks of a typed fill (the read may be a price of 0 or a fee beyond the
 * INT range) and keeps its order price and identity (order type, ordered shares, order time), so a later screenshot matches the fill exactly.
 */
export function rowPatch(row: VrPendingRow, costPpm: number): Omit<NewVrFill, 'runId'> {
  const p = parseVrFillBody({
    side: row.side, shares: row.shares, price: formatUsd(row.price), fee: row.fee === null ? undefined : formatUsd(BigInt(row.fee) * 100n), filledOn: row.filledOn,
  }, costPpm)
  return { ...p, source: 'capture', orderPrice: row.orderPrice, orderType: row.orderType, orderedShares: row.orderedShares, orderTime: row.orderTime }
}

// The decision is committed already, so any failure here is only logged: the screenshot sweep removes an orphan at the next start.
export async function dropImageIfDone(captureId: number, deps: VrPendingDeps): Promise<void> {
  try {
    if (await deps.repos.vrPendingRepo.hasPendingForCapture(captureId)) return
    await deps.repos.captureImageRepo.deleteFor(captureId)
  } catch (e) {
    console.error('capture image delete failed:', captureId, String(e))
  }
}

/** `dupPrice` and `dupOf` are the mark shown now: the stored one, else a match against the fills booked since. */
export async function pendingViews(runId: number, rows: readonly VrPendingRow[], deps: VrPendingDeps): Promise<VrPendingView[]> {
  const [withImage, marks, updates] = await Promise.all([
    deps.repos.captureImageRepo.existingIds([...new Set(rows.map((r) => r.captureId))]),
    loadShownMarks(runId, rows, deps.repos, deps.today),
    loadUpdatedFills(runId, rows, deps.repos),
  ])
  return rows.map((r) => ({
    id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
    dateAfterToday: r.filledOn > deps.today, dupPrice: marks.get(r.id)?.price ?? null, dupOf: marks.get(r.id) ?? null, orderPrice: r.orderPrice, hasImage: withImage.has(r.captureId), updatesFill: updates.get(r.id) ?? null, createdAt: r.createdAt,
  }))
}
