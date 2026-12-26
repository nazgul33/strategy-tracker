import { DomainError, type ISODate } from '@st/core'
import type { BookingDeps } from './booking'
import type { BookedOutcome } from './booking-notify'
import { confirmMrPendingUnlocked } from './confirm-pending'
import type { CorrectionRow } from './correction-types'
import { applyMrCorrectionUnlocked, dismissMrCorrectionUnlocked } from './corrections'
import { replaceInPlace } from './replace'
import { pendingEvidence, readOf } from '../pending-evidence'
import { DayRefused, DayStale, heldBy, type DayCounts, type TakeTick } from '../pending-press'
import { deleteMrFillUnlocked } from './recompute'
import type { FillRow, PendingRow, RunRow } from '../repo-types'
import { decisionOf } from '../vision-records'
import type { CaptureReadRow, DecisionRecord } from '../vision-records-types'

export interface DeleteOp { kind: 'delete'; keys: string[]; fill: FillRow; dismiss: CorrectionRow | null }
export interface ApplyOp { kind: 'apply'; keys: string[]; correction: CorrectionRow; fill: FillRow }
export interface ReplaceOp { kind: 'replace'; keys: string[]; row: PendingRow; fill: FillRow; keep: boolean }
export interface BookOp { kind: 'book'; keys: string[]; row: PendingRow; tick: TakeTick; day: ISODate; keep: boolean }
export interface ClearOp { row: PendingRow; fill: FillRow; day: ISODate }

/** One day's work in the order D-MR2 runs it; `ticked` is every ticked key of the day, in the order a refusal holds them. */
export interface DayPlan {
  /** Highest fill id first. */
  deletes: DeleteOp[]
  /** By fill id. */
  edits: (ApplyOp | ReplaceOp)[]
  /** Buys before sells, then by row id. */
  books: BookOp[]
  clears: ClearOp[]
  ticked: string[]
}

export interface StepsDone { counts: DayCounts; outcomes: BookedOutcome[]; captureIds: number[] }

/** A booking code the booking core throws as a plain `Error`: the line is refused with it. */
const PLAIN_REFUSALS: ReadonlySet<string> = new Set(['no-empty-bucket', 'invalid-bucket'])
/** The row (or correction) this day meant to decide is no longer waiting: the page is out of date. */
const NO_LONGER_WAITING: ReadonlySet<string> = new Set(['pending-not-pending', 'pending-not-found-or-not-pending'])

/**
 * Runs one step of a line. A refusal of the step (a `DomainError`, or a booking code thrown as a plain error) refuses the day naming the line's keys,
 * every other ticked key held (D25); a row that is no longer waiting makes the day stale; anything else is no refusal and goes on up.
 */
async function lineStep<T>(keys: readonly string[], ticked: readonly string[], step: () => Promise<T>): Promise<T> {
  try {
    return await step()
  } catch (e) {
    if (e instanceof DomainError && e.kind === 'correction-not-open') throw new DayStale()
    if (e instanceof Error && !(e instanceof DomainError) && NO_LONGER_WAITING.has(e.message)) throw new DayStale()
    const code = e instanceof DomainError ? e.kind : e instanceof Error && PLAIN_REFUSALS.has(e.message) ? e.message : null
    if (code === null) throw e
    throw new DayRefused(heldBy(new Map(keys.map((k) => [k, code])), ticked), code)
  }
}

/** The decision a cleared `same` row writes: its own values, confirmed; the fill it equals keeps its own. */
function clearRecord(op: ClearOp, read: CaptureReadRow | undefined): DecisionRecord {
  const { row, fill, day } = op
  return {
    decision: read === undefined ? null : decisionOf(read, row.runId, 'confirmed', { side: row.side, shares: row.shares, price: row.price, filledOn: day, fee: row.fee ?? fill.fee }, row.fee !== (read.fee ?? null)),
    keepCaptureId: null,
  }
}

/**
 * The four steps of one MR day (D-MR2), in the caller's run lock and database transaction, on `deps.repos`: (1) deletes, highest fill id first (a delete
 * on a correction's line dismisses the correction too); (2) in-place edits by fill id: a correction applied, a row replacing its fill; (3) bookings,
 * buys before sells; (4) the `same` rows flip `confirmed` with a decision of their own values and nothing written onto their fills. Nothing is sent
 * and no image is dropped here: the outcomes go back to the caller for after the commit.
 */
export async function runDaySteps(plan: DayPlan, run: RunRow, deps: BookingDeps): Promise<StepsDone> {
  const outcomes: BookedOutcome[] = []
  const captureIds = new Set<number>()
  const seen = (row: PendingRow): void => { if (row.captureId !== null) captureIds.add(row.captureId) }

  for (const op of plan.deletes) {
    await lineStep(op.keys, plan.ticked, async () => {
      const { orphanedIds } = await deleteMrFillUnlocked(run.id, op.fill.id, deps)
      if (op.dismiss !== null) await dismissMrCorrectionUnlocked(op.dismiss, deps)
      outcomes.push({ cancelledIds: [], attribution: null, orphanedIds })
    })
  }
  for (const op of plan.edits) {
    await lineStep(op.keys, plan.ticked, async () => {
      if (op.kind === 'apply') {
        outcomes.push({ cancelledIds: (await applyMrCorrectionUnlocked(op.correction, deps)).cancelledIds, attribution: null })
      } else {
        outcomes.push({ cancelledIds: (await replaceInPlace(op.row, op.fill, deps, { keepImage: op.keep })).cancelledIds, attribution: null })
        seen(op.row)
      }
    })
  }
  for (const op of plan.books) {
    await lineStep(op.keys, plan.ticked, async () => {
      outcomes.push(await confirmMrPendingUnlocked(
        op.row, run, { bucketIdx: op.tick.bucketIdx ?? null, bucketIntent: op.tick.bucketIntent ?? null, filledOn: op.day }, deps, { keepImage: op.keep },
      ))
      seen(op.row)
    })
  }
  if (plan.clears.length > 0) {
    const evidence = await pendingEvidence('mr', plan.clears.map((c) => c.row), deps.repos)
    for (const op of plan.clears) {
      if ((await deps.repos.pendingRepo.decide(op.row.id, 'confirmed', undefined, clearRecord(op, readOf(evidence.get(op.row.id))))) === false) throw new DayStale()
      seen(op.row)
    }
  }
  return {
    counts: {
      booked: plan.books.length, deleted: plan.deletes.length, applied: plan.edits.length, cleared: plan.clears.length, settled: 0,
    },
    outcomes,
    captureIds: [...captureIds],
  }
}
