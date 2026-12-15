import { DomainError, type ISODate } from '@st/core'
import type { FillBookingDeps } from './booking'
import { notifyBookingOutcome } from './booking-notify'
import type { CorrectionRow } from './correction-types'
import { mrRunGroups, type MrViewDeps } from './mr-pending-view'
import {
  runDaySteps, type ApplyOp, type BookOp, type ClearOp, type DayPlan, type DeleteOp, type ReplaceOp, type StepsDone,
} from './mr-confirm-checked-steps'
import { checkTicks, DayRefused, DayStale, heldBy, pressDays, type PressBody, type PressGroup, type PressResult, type TakeTick } from './pending-press'
import { groupKey, type ViewGroup } from './pending-view'
import { requireOpenRun } from './require-run'
import type { FillRow, InTransaction, PendingRow, RunRow } from './repo-types'
import { withRunLock } from './run-lock'
import { dropImageIfDone, imageRuleDeps } from './vision-records'

export interface MrPressDeps extends FillBookingDeps {
  inTransaction: InTransaction
  defaultCostPpm: number
  repos: FillBookingDeps['repos'] & MrViewDeps['repos']
}

const idOf = (key: string): number => Number(key.slice(1))
const sideRank = (row: PendingRow): number => (row.side === 'sell' ? 1 : 0)

/** The ticked keys of a day in the order a refusal holds them: each group's takes, then its deletes (as `pressDays` lists them). */
const tickedOf = (groups: readonly PressGroup[]): string[] => groups.flatMap((g) => [...g.take.map((t) => t.key), ...g.delete])

interface DayData { rows: Map<number, PendingRow>; fills: Map<number, FillRow>; corrections: Map<number, CorrectionRow> }

/**
 * Reads each tick into the step of its line (D-MR2): both boxes of an `update` or `differs` line replace in place (a row) or apply (a correction);
 * a right box alone deletes (and dismisses the correction of its line); a row alone books; a `same` row clears. A correction taken without its fill,
 * or a bucket pick sent with a replace's or an apply's left key, refuses that line `invalid-body`.
 */
function planDay(rebuilt: readonly ViewGroup[], groups: readonly PressGroup[], data: DayData): DayPlan {
  const ticked = tickedOf(groups)
  const takes = new Map<string, TakeTick>(groups.flatMap((g) => g.take.map((t): [string, TakeTick] => [t.key, t])))
  const deleted = new Set(groups.flatMap((g) => g.delete))
  const keep = new Set(groups.flatMap((g) => g.keep))
  const sent = new Set(groups.map((g) => groupKey(g.day, g.side)))
  const deletes: DeleteOp[] = [], edits: (ApplyOp | ReplaceOp)[] = [], books: BookOp[] = [], clears: ClearOp[] = []
  const invalid = new Set<string>()
  const need = <T>(v: T | undefined): T => { if (v === undefined) throw new DayStale(); return v }

  for (const g of rebuilt.filter((x) => sent.has(x.key))) {
    for (const line of g.lines) {
      const { left, right } = line
      const tick = left === null ? undefined : takes.get(left.key)
      const del = right !== null && deleted.has(right.key)
      const isCorrection = left !== null && left.key.startsWith('C')
      if (tick !== undefined && del) {
        const both = [left!.key, right!.key]
        if ((line.kind !== 'update' && line.kind !== 'differs') || tick.bucketIdx != null || tick.bucketIntent != null) both.forEach((k) => invalid.add(k))
        else if (isCorrection) edits.push({ kind: 'apply', keys: both, correction: need(data.corrections.get(idOf(left!.key))), fill: need(data.fills.get(idOf(right!.key))) })
        else edits.push({ kind: 'replace', keys: both, row: need(data.rows.get(idOf(left!.key))), fill: need(data.fills.get(idOf(right!.key))), keep: keep.has(left!.key) })
      } else if (tick !== undefined) {
        if (isCorrection) invalid.add(left!.key)
        else books.push({ kind: 'book', keys: [left!.key], row: need(data.rows.get(idOf(left!.key))), tick, day: g.day, keep: keep.has(left!.key) })
      } else if (del) {
        deletes.push({ kind: 'delete', keys: [right!.key], fill: need(data.fills.get(idOf(right!.key))), dismiss: isCorrection ? need(data.corrections.get(idOf(left!.key))) : null })
      } else if (line.kind === 'same' && left !== null && left.disabled === 'same' && right !== null && !isCorrection) {
        clears.push({ row: need(data.rows.get(idOf(left.key))), fill: need(data.fills.get(idOf(right.key))), day: g.day })
      }
    }
  }
  if (invalid.size > 0) throw new DayRefused(heldBy(new Map([...invalid].map((k) => [k, 'invalid-body'])), ticked), 'invalid-body')
  return {
    deletes: deletes.sort((a, b) => b.fill.id - a.fill.id),
    edits: edits.sort((a, b) => a.fill.id - b.fill.id),
    books: books.sort((a, b) => sideRank(a.row) - sideRank(b.row) || a.row.id - b.row.id),
    clears,
    ticked,
  }
}

/** One day of the press on the transaction's repositories: the run, the day's groups and the ticks are checked as the day will write them, then the four steps run. */
async function pressDay(runId: number, day: string, groups: PressGroup[], repos: MrPressDeps['repos'], deps: MrPressDeps): Promise<StepsDone> {
  const inTx: MrPressDeps = { ...deps, repos }
  let run: RunRow
  try {
    run = await requireOpenRun(repos, runId)
  } catch (e) {
    if (e instanceof DomainError && e.kind === 'run-closed') throw new DayRefused(tickedOf(groups).map((key) => ({ key, error: 'run-closed' })), 'run-closed')
    throw e
  }
  const rebuilt = await mrRunGroups(run, inTx, [day])
  checkTicks(rebuilt, groups)
  const [pendings, opens, fills] = await Promise.all([repos.pendingRepo.listPending(), repos.correctionRepo.listOpen(), repos.fillRepo.listForRun(runId)])
  const plan = planDay(rebuilt, groups, {
    rows: new Map(pendings.filter((p) => p.runId === runId).map((p) => [p.id, p])),
    fills: new Map(fills.map((f) => [f.id, f])),
    corrections: new Map(opens.filter((c) => c.runId === runId).map((c) => [c.id, c])),
  })
  return runDaySteps(plan, run, inTx)
}

/**
 * The MR press (D22, D-MR1 to D-MR6): each day of the body is one hold of the run lock and one database transaction, so a refused or stale day writes
 * nothing and the next day goes on. The notices (cancelled legs, attribution, orphaned legs) go out after the commit and the lock, and the screenshots
 * whose rows the day decided are dropped when the image rule allows; a failure there is logged and never refuses the written day.
 */
export function confirmCheckedMr(runId: number, body: PressBody, deps: MrPressDeps): Promise<PressResult> {
  return pressDays(body, async (day, groups) => {
    const done = await withRunLock(runId, () => deps.inTransaction((repos) => pressDay(runId, day, groups, repos as MrPressDeps['repos'], deps)))
    for (const outcome of done.outcomes) await notifyBookingOutcome(runId, outcome, deps)
    for (const captureId of done.captureIds) {
      try {
        await dropImageIfDone(captureId, imageRuleDeps(deps.repos, deps.today as ISODate, (id) => deps.repos.pendingRepo.hasLiveForCapture(id)))
      } catch (e) {
        console.error('capture image drop failed after a press day:', day, captureId, String(e))
      }
    }
    return done.counts
  }, { stopAfterFailure: false })
}
