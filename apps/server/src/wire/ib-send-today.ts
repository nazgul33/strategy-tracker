import type { SplitPauseDeps } from '../domain/split-pause-types'
import type { TodayAnswer } from '../domain/today-answer'
import { sendWaitingOrders } from './ib-waiting-send'

/** The day's orders of one IB run, when it waits for them (a skipped row today, `sendWaitingOrders`). */
export async function sendIbToday(deps: SplitPauseDeps, runId: number): Promise<TodayAnswer> {
  const run = await deps.repos.ibRunRepo.get(runId)
  if (!run) return { kind: 'none', why: 'inactive' }
  const sent = await sendWaitingOrders(deps, run.ticker, [], 'a resumed run', new Set([run.id]))
  return sent.has(run.id) ? { kind: 'sent', same: false } : { kind: 'none', why: 'nothing-due' }
}
