import { DomainError } from '@st/core'
import type { FillBookingDeps } from './booking'
import { byIdAsc, rebuildState } from './recompute'
import { requireOpenMrRun } from './require-run'
import { withRunLock } from '../run-lock'
import { mrSplitGate } from '../split-gate'

export interface MoveFillsInput { fillIds: number[]; toBucket: number }

/**
 * Re-points the ticked fills of one bucket to another bucket, then re-derives the run state from the whole history (the books only:
 * no order is changed, retired or announced). The patched history is replayed first, so a move the replay refuses (e.g. a sell left
 * with nothing to sell) throws its own DomainError with nothing written. The cash the replay differs from the stored cash by is
 * booked as one 'adjust' ledger row (reason 'fill-move'); the same amount is answered as deltaCents. Runs under the per-run lock.
 * A closed run refuses a move (`run-closed`) before anything is read.
 * A move is refused with `move-planned-since` when bucket A or B has an order of any kind or status dated after the earliest ticked
 * fill: those orders were planned on the old books and a move never reopens or edits an order.
 */
export function moveMrFills(runId: number, input: MoveFillsInput, deps: FillBookingDeps): Promise<{ moved: number; deltaCents: number }> {
  return withRunLock(runId, () => moveFillsUnlocked(runId, input, deps))
}

async function moveFillsUnlocked(runId: number, input: MoveFillsInput, deps: FillBookingDeps): Promise<{ moved: number; deltaCents: number }> {
  const repos = deps.repos
  const run = await requireOpenMrRun(repos, runId)
  if (!repos.fillRepo.moveToBucket) throw new Error('fill-history-unavailable')
  const history = byIdAsc(await repos.fillRepo.listForRun(runId))
  const ids = new Set(input.fillIds)
  const ticked = history.filter((f) => ids.has(f.id))
  if (ids.size === 0 || ticked.length !== ids.size) throw new DomainError('no-fill')

  const from = ticked[0]!.bucketIdx
  if (ticked.some((f) => f.bucketIdx !== from)) throw new DomainError('mixed-buckets')
  const to = input.toBucket
  if (to === from) throw new DomainError('same-bucket')
  const state = await repos.bucketRepo.loadState(runId)
  if (!Number.isInteger(to) || to < 0 || to >= state.buckets.length) throw new DomainError('invalid-bucket')

  await mrSplitGate(repos, runId, ticked.map((f) => f.filledOn), deps.today)

  const earliest = ticked.reduce((min, f) => (f.filledOn < min ? f.filledOn : min), ticked[0]!.filledOn)
  const orders = await repos.orderRepo.listForRunFrom(runId, earliest)
  if (orders.some((o) => (o.bucketIdx === from || o.bucketIdx === to) && o.tradeDate > earliest)) throw new DomainError('move-planned-since')

  const patched = history.map((f) => (ids.has(f.id) ? { ...f, bucketIdx: to } : f))
  const rebuilt = rebuildState(patched, run.poolCents, deps.today, state.buckets.length, await repos.runSplitRepo.listForRun(runId))

  const delta = rebuilt.cashCents - state.cashCents
  await repos.fillRepo.moveToBucket(runId, ticked.map((f) => f.id), to)
  await repos.bucketRepo.saveState(runId, rebuilt)
  if (delta !== 0) {
    const ref = { fillIds: ticked.map((f) => f.id), bookedOn: deps.today, reason: 'fill-move' }
    await repos.ledgerRepo.insert({ runId, kind: 'adjust', amountCents: delta, ref: JSON.stringify(ref) })
  }
  return { moved: ticked.length, deltaCents: delta }
}
