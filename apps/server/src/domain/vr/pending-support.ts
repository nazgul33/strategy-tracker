import type { ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { SplitHoldRepos } from '../run-split-hold'
import { dropImageIfDone, imageRuleDeps } from '../vision-records'
import { isBrokerRow, pendingEvidence, readOf, type BrokerEvidenceRepo } from '../pending-evidence'
import type { CaptureReadRepo } from '../vision-records-types'
import { parseVrFillBody } from './booking'
import { loadShownMarks, type VrShownMark } from './pending-dups'
import { isVrEdited } from './pending-review'
import { loadUpdatedFills, type VrUpdatedFill } from './pending-updates'
import type { NewVrFill, VrPendingRow, VrRepos } from './repo-types'
import { captureIdsOf } from '../capture-ids'

export interface VrPendingDeps {
  repos: Pick<VrRepos, 'vrRunRepo' | 'vrPendingRepo' | 'vrFillRepo' | 'vrCashRepo' | 'vrCaptureShownRepo'> & SplitHoldRepos & {
    captureImageRepo: {
      deleteFor(captureId: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>>; keptIds(ids: number[]): Promise<Set<number>>
      isKept(captureId: number): Promise<boolean>; isSample(captureId: number): Promise<boolean>
    }
    captureReadRepo: Pick<CaptureReadRepo, 'forPending' | 'hasListedSetAside'>
    brokerEvidenceRepo?: BrokerEvidenceRepo
  }
  today: ISODate
}

export interface VrPendingView extends Omit<VrPendingRow, 'runId' | 'status' | 'orderType' | 'orderedShares' | 'orderTime' | 'dupPrice' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'> {
  hasImage: boolean
  /** The screenshot is kept for review (a kept screenshot stays kept whatever a decision answers). */
  imageKept: boolean
  /** The owner changed side, shares, price, date, fee or order price from what the screenshot read (the one rule `isEditedRead`); false for a row with no read. */
  edited: boolean
  /** What the mark cites (its `price` is the price the row may duplicate); null without a mark. A row stored before kinds were kept has a null kind, day, shares and order price. */
  dupOf: VrShownMark | null
  /** The booked fill this row updates (more of the same order executed): the view pairs them as an `update` line. */
  updatesFill: VrUpdatedFill | null
}

/**
 * The fill a waiting row books, without its run: the row passes the format checks of a typed fill (the read may be a price of 0 or a fee beyond the
 * INT range) and keeps its order price and identity (order type, ordered shares, order time), so a later screenshot matches the fill exactly.
 * A broker row books with source `broker` and its `broker_fill_id`.
 */
export function rowPatch(row: VrPendingRow, costPpm: number): Omit<NewVrFill, 'runId'> {
  const p = parseVrFillBody({
    side: row.side, shares: row.shares, price: formatUsd(row.price), fee: row.fee === null ? undefined : formatUsd(BigInt(row.fee) * 100n), filledOn: row.filledOn,
  }, costPpm)
  const order = { orderPrice: row.orderPrice, orderType: row.orderType, orderedShares: row.orderedShares, orderTime: row.orderTime }
  return isBrokerRow(row) ? { ...p, source: 'broker', brokerFillId: row.brokerFillId, ...order } : { ...p, source: 'capture', ...order }
}

/**
 * Deletes the screenshot of a capture once the one image rule allows it (`dropImageIfDone`: no row of it waits, no set-aside read of it is listed, it is
 * neither kept nor a marked sample). Calls, reads and decisions stay. The decision is committed already, so any failure here is only logged.
 */
export const dropVrImageIfDone = (captureId: number, deps: VrPendingDeps): Promise<void> =>
  dropImageIfDone(captureId, imageRuleDeps(deps.repos, deps.today, (id) => deps.repos.vrPendingRepo.hasPendingForCapture(id)))

/** `dupOf` is the mark shown now: the stored one, else a match against the fills booked since. */
export async function pendingViews(runId: number, rows: readonly VrPendingRow[], deps: VrPendingDeps): Promise<VrPendingView[]> {
  const captureIds = captureIdsOf(rows)
  const [withImage, kept, evidence, marks, updates] = await Promise.all([
    deps.repos.captureImageRepo.existingIds(captureIds),
    deps.repos.captureImageRepo.keptIds(captureIds),
    pendingEvidence('vr', rows, deps.repos),
    loadShownMarks(runId, rows, deps.repos, deps.today),
    loadUpdatedFills(runId, rows, deps.repos),
  ])
  return rows.map((r) => ({
    id: r.id, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead,
    dupOf: marks.get(r.id) ?? null, orderPrice: r.orderPrice,
    hasImage: r.captureId !== null && withImage.has(r.captureId), imageKept: r.captureId !== null && kept.has(r.captureId), edited: isVrEdited(readOf(evidence.get(r.id)), r), updatesFill: updates.get(r.id) ?? null, createdAt: r.createdAt,
  }))
}
