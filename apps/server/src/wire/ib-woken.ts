import type { IbRunRepo, IbRunRow } from '../domain/ib/repo-types'
import type { TodayAnswer } from '../domain/today-answer'
import type { SplitHooks } from './run-resume'

/**
 * Today's orders of a run that his answer or entry woke; undefined for a write that woke nothing. `run` is the row read before the write. Call
 * with no run lock held. Never rejects: the write is stored.
 */
export async function sendIfWoken(
  repos: { ibRunRepo: Pick<IbRunRepo, 'get'> }, hooks: SplitHooks | undefined, run: IbRunRow,
): Promise<TodayAnswer | undefined> {
  try {
    if (run.pauseCause !== 'split' || (await repos.ibRunRepo.get(run.id))?.status !== 'active') return undefined
    return (await hooks?.sendToday(run.id)) ?? { kind: 'none', why: 'off' }
  } catch (e) {
    console.error('ib answer: sending today\'s orders failed:', { runId: run.id }, String(e))
    return { kind: 'none', why: 'failed' }
  }
}
