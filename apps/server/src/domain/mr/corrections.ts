import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { BookingDeps, FillBookingDeps, FillRow } from './booking'
import { notifyBookingOutcome } from './booking-notify'
import { isCorrectionStale, type CorrectionRow } from './correction-types'
import { rebookMrFillUnlocked } from './recompute'
import { requireOpenMrRun } from './require-run'
import { withRunLock } from '../run-lock'
import { decisionOf } from '../vision-records'

export interface CorrectionView extends CorrectionRow { stale: boolean }

export async function listOpenMrCorrections(deps: BookingDeps): Promise<CorrectionView[]> {
  const rows = await deps.repos.correctionRepo.listOpen()
  const fillsByRun = new Map<number, FillRow[]>()
  const views: CorrectionView[] = []
  for (const row of rows) {
    if (!fillsByRun.has(row.runId)) fillsByRun.set(row.runId, await deps.repos.fillRepo.listForRun(row.runId))
    const fill = fillsByRun.get(row.runId)!.find((f) => f.id === row.fillId)
    views.push({ ...row, stale: isCorrectionStale(row, fill) })
  }
  return views
}

// Patch only the correction's target fill (never books a new one). The whole
// sequence runs under the run lock, so a concurrent second apply waits and then
// fails the open check; rebook-then-decide is therefore safe. The decision of
// every conflict read that cites the correction (`confirmed`: the read was right,
// the proposed values are final) is written in the transaction that flips the correction.
export async function applyMrCorrection(id: number, deps: FillBookingDeps): Promise<{ deltaCents: number }> {
  const repo = deps.repos.correctionRepo
  const first = await repo.get(id)
  if (!first) throw new DomainError('correction-not-found')
  const applied = await withRunLock(first.runId, async () => {
    const row = await repo.get(id)
    if (!row) throw new DomainError('correction-not-found')
    return applyMrCorrectionUnlocked(row, deps)
  })
  await notifyBookingOutcome(first.runId, { cancelledIds: applied.cancelledIds, attribution: null }, deps)
  return { deltaCents: applied.deltaCents }
}

// The core of applyMrCorrection, for a caller that holds the run's lock and has just read `row` (the lock is not reentrant).
// It never notifies: the caller passes `cancelledIds` to notifyBookingOutcome once its lock is released.
// The fill's place in its bucket does not matter: an in-place edit is not refused `not-last` (only a delete is).
export async function applyMrCorrectionUnlocked(row: CorrectionRow, deps: BookingDeps): Promise<{ deltaCents: number; cancelledIds: number[] }> {
  const repo = deps.repos.correctionRepo
  if (row.status !== 'open') throw new DomainError('correction-not-open')
  // an applied correction is a fill edit: a closed run is a record (a dismiss writes no books and stays allowed)
  await requireOpenMrRun(deps.repos, row.runId)
  const fill = (await deps.repos.fillRepo.listForRun(row.runId)).find((f) => f.id === row.fillId)
  if (!fill || isCorrectionStale(row, fill)) throw new DomainError('correction-stale')
  // rebookMrFillUnlocked, not rebookMrFill: the lock is not reentrant.
  const { deltaCents, cancelledIds } = await rebookMrFillUnlocked(row.runId, {
    fillId: fill.id,
    shares: row.proposedShares ?? fill.shares,
    priceStr: formatUsd(row.proposedPrice),
    feeCents: row.proposedFee ?? fill.fee,
    filledOn: fill.filledOn,
  }, deps, { reason: 'capture-correction', correctionId: row.id })
  const reads = await deps.repos.captureReadRepo.forCorrection(row.id)
  const proposed = { shares: row.proposedShares ?? fill.shares, price: row.proposedPrice, fee: row.proposedFee ?? fill.fee }
  const decisions = reads.map((read) => decisionOf(read, row.runId, 'confirmed', { side: read.side, filledOn: fill.filledOn, ...proposed }, false))
  if (!(await repo.decide(row.id, 'applied', decisions))) throw new DomainError('correction-not-open')
  return { deltaCents, cancelledIds }
}

// A dismissed correction writes `rejected` for each conflict read that cites it (the read was wrong).
export async function dismissMrCorrection(id: number, deps: BookingDeps): Promise<void> {
  const first = await deps.repos.correctionRepo.get(id)
  if (!first) throw new DomainError('correction-not-found')
  await withRunLock(first.runId, () => dismissMrCorrectionUnlocked(first, deps))
}

// The core of dismissMrCorrection, for a caller that holds the run's lock; `decide` refuses a row that is no longer open.
export async function dismissMrCorrectionUnlocked(row: CorrectionRow, deps: BookingDeps): Promise<void> {
  const reads = await deps.repos.captureReadRepo.forCorrection(row.id)
  const decisions = reads.map((read) => decisionOf(read, row.runId, 'rejected', null, false))
  if (!(await deps.repos.correctionRepo.decide(row.id, 'dismissed', decisions))) throw new DomainError('correction-not-open')
}
