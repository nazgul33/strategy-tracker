import { DomainError } from '@st/core'
import { withRunLock } from '../run-lock'
import { checkVrFillSet } from './booking'
import { requireOpenVrRunNow } from './closed'
import { leavesWaiting, loadShownMarks } from './pending-dups'
import { planVrConfirmAll, type VrConfirmAllPlan } from './pending-plan'
import { vrDecisionOf } from './pending-review'
import { dropVrImageIfDone, pendingViews, rowPatch, type VrPendingDeps, type VrPendingView } from './pending-support'
import type { DecisionRecord } from '../vision-records-types'
import { VR_SHOWN_FROM, VrPendingChangedError, type NewVrFill, type VrRepos, type VrRunRow } from './repo-types'
import { fillView, type VrFillView } from './view'

export interface VrConfirmAllDeps extends VrPendingDeps {
  repos: VrPendingDeps['repos'] & Pick<VrRepos, 'vrCycleRepo' | 'vrCaptureShownRepo'>
}

/** What the owner saw before the press: the ids of the rows to book and of the fills to replace. */
export interface VrConfirmAllSeen { rowIds: number[]; replaceFillIds: number[] }

export interface VrConfirmAllResult { confirmed: number; replaced: number; skippedUndated: number; skippedOutsideCycle: number; skippedSuperseded: number; skippedFuture: number; skippedMarked: number }

export interface VrConfirmAllPreview { book: VrPendingView[]; replace: VrFillView[]; skippedUndated: number; skippedOutsideCycle: number; skippedSuperseded: number; skippedFuture: number; skippedMarked: number }

/** The stored `vrShownFrom`; 0 (no screenshot counts as read before shown records were kept) when absent or not a whole number. */
export function shownFromOf(settings: Record<string, string>): number {
  const v = settings[VR_SHOWN_FROM]
  return v !== undefined && /^\d+$/.test(v) ? Number(v) : 0
}

async function loadPlan(run: VrRunRow, deps: VrConfirmAllDeps) {
  const [rows, fills, cycle, settings] = await Promise.all([
    deps.repos.vrPendingRepo.listForRun(run.id), deps.repos.vrFillRepo.listForRun(run.id), deps.repos.vrCycleRepo.latest(run.id), deps.repos.settingsRepo.getAll(),
  ])
  const shown = await deps.repos.vrCaptureShownRepo.listForRun(run.id, cycle?.startDate)
  // The marks the owner sees (stored, else worked out now): a row marked for another day or an impossible price is left waiting.
  const waiting = rows.filter((r) => r.status === 'pending')
  const marks = await loadShownMarks(run.id, waiting, deps.repos, deps.today)
  const marked = new Set(waiting.filter((r) => leavesWaiting(marks.get(r.id) ?? null)).map((r) => r.id))
  return { plan: planVrConfirmAll(run, rows, fills, shown, cycle, deps.today, shownFromOf(settings), marked), fills, cycle }
}

function sameIds(a: readonly number[], b: readonly number[]): boolean {
  const sorted = [...b].sort((x, y) => x - y)
  return a.length === b.length && [...a].sort((x, y) => x - y).every((id, i) => id === sorted[i])
}

const skips = (p: VrConfirmAllPlan) => ({ skippedUndated: p.skippedUndated, skippedOutsideCycle: p.skippedOutsideCycle, skippedSuperseded: p.skippedSuperseded, skippedFuture: p.skippedFuture, skippedMarked: p.skippedMarked })

/** The rows Confirm all would book and the fills it would replace, as the owner is shown them. */
export async function previewVrConfirmAll(run: VrRunRow, deps: VrConfirmAllDeps): Promise<VrConfirmAllPreview> {
  const { plan, cycle } = await loadPlan(run, deps)
  return { book: await pendingViews(run.id, plan.book, deps), replace: plan.replace.map((f) => fillView(f, cycle)), ...skips(plan) }
}

/**
 * Confirm all, all or nothing under one run lock: for each (day, side) the waiting rows cover, the booked fills the newest screenshot did not show
 * are deleted and its rows booked (the screenshot is the truth for its day and side). `seen` is what the preview listed; a list that differs now, or no `seen`, is
 * `vr-pending-changed`. The split gate and the books of the final set of fills are checked first, and one refusal refuses the whole press.
 */
export function confirmAllVrPending(run: VrRunRow, deps: VrConfirmAllDeps, seen: VrConfirmAllSeen | null): Promise<VrConfirmAllResult> {
  return withRunLock(run.id, async () => {
    const fresh = await requireOpenVrRunNow(deps.repos.vrRunRepo, run.id)
    const { plan, fills } = await loadPlan(fresh, deps)
    if (seen === null || !sameIds(seen.rowIds, plan.book.map((r) => r.id)) || !sameIds(seen.replaceFillIds, plan.replace.map((f) => f.id))) {
      throw new DomainError('vr-pending-changed')
    }
    const result: VrConfirmAllResult = { confirmed: plan.book.length, replaced: plan.replace.length, ...skips(plan) }
    if (plan.book.length === 0) return result
    const patches = plan.book.map((r) => rowPatch(r, fresh.costPpm))
    const replaced = new Set(plan.replace.map((f) => f.id))
    await checkVrFillSet(fresh, [...fills.filter((f) => !replaced.has(f.id)), ...patches], [...new Set(patches.map((p) => p.filledOn))], deps)
    const add: NewVrFill[] = patches.map((p) => ({ runId: fresh.id, ...p }))
    // Buys go in first, so a same-day buy and sell of one press get the ids in the order the day was traded.
    add.sort((a, b) => (a.side === b.side ? 0 : a.side === 'buy' ? -1 : 1))
    // Every row's decision is written in the press's transaction, in the order of `rowIds`; a press never keeps a screenshot.
    const reads = await deps.repos.captureReadRepo.forPending('vr', plan.book.map((r) => r.id))
    const records = plan.book.map((r, i): DecisionRecord => ({ decision: vrDecisionOf(reads.get(r.id), r, 'confirmed', patches[i]!), keepCaptureId: null }))
    try {
      await deps.repos.vrPendingRepo.confirmReplacing({ runId: fresh.id, rowIds: plan.book.map((r) => r.id), deleteFillIds: [...replaced], fills: add, records })
    } catch (e) {
      if (e instanceof VrPendingChangedError) throw new DomainError('vr-pending-changed')
      throw e
    }
    for (const captureId of new Set(plan.book.map((r) => r.captureId))) await dropVrImageIfDone(captureId, deps)
    return result
  })
}
