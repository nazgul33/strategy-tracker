import type { IbRunRepo, IbRunRow } from '../domain/ib/repo-types'
import { readForPlan, type IbPlanDeps } from '../domain/ib/runs'
import { withRunLock } from '../domain/run-lock'
import type { TodayAnswer } from '../domain/today-answer'
import type { SplitHooks } from './run-resume'

/**
 * Whether the day's price blocks the plan of a run that is not paused, as a jump or as a price that does not fit a split it counts: his answer or
 * entry is then what unblocks it (`sendIfWoken`). Read before the write, with no run lock held. Never rejects: a read that fails is logged and counts as no block.
 */
export async function jumpBlocks(deps: IbPlanDeps, run: IbRunRow): Promise<boolean> {
  if (run.status !== 'active') return false
  try {
    const kind = (await withRunLock(run.id, () => readForPlan(run, deps))).splitBlock?.kind
    return kind === 'jump' || kind === 'price-old-terms'
  } catch (e) {
    console.error('ib answer: reading the jump block failed:', { runId: run.id }, String(e))
    return false
  }
}

/**
 * Today's orders of a run that his answer or entry woke (a split had paused it) or unblocked (`jumped`: `jumpBlocks` before the write);
 * undefined for any other write. `run` is the row read before the write. Call with no run lock held. Never rejects: the write is stored.
 */
export async function sendIfWoken(
  repos: { ibRunRepo: Pick<IbRunRepo, 'get'> }, hooks: SplitHooks, run: IbRunRow, jumped = false,
): Promise<TodayAnswer | undefined> {
  try {
    if ((run.pauseCause !== 'split' && !jumped) || (await repos.ibRunRepo.get(run.id))?.status !== 'active') return undefined
    return await hooks.sendToday(run.id)
  } catch (e) {
    console.error('ib answer: sending today\'s orders failed:', { runId: run.id }, String(e))
    return { kind: 'none', why: 'failed' }
  }
}
