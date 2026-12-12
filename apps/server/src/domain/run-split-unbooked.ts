import { prevTradingDay, type ISODate } from '@st/calendar'
import { CHOICE_TTL_MS } from './capture-choice'
import type { SplitAnswerRepos, SplitRunRef } from './run-split-view'

/**
 * Whether the run may still have a fill dated before the split's day that is not booked (C4's refinement): then it is asked, not answered by itself,
 * because booking that fill later would be refused once an answer exists. Mean reversion: an order dated the last trading day before the split's day
 * that is `open` or `stale` (the morning rolls yesterday's open orders to `stale`; a `filled` or `cancelled` one is settled), or a pending fill row of
 * the run. VR: a pending fill row of the run, or any open capture choice (a choice does not say which run it will go to, so asking is the safe side).
 */
export async function hasUnbookedFills(repos: SplitAnswerRepos, run: SplitRunRef, day: ISODate, now: Date): Promise<boolean> {
  if (run.strategy === 'mr') {
    const orders = await repos.orderRepo.listForRun(run.id, prevTradingDay(day))
    if (orders.some((o) => o.status === 'open' || o.status === 'stale')) return true
    if ((await repos.pendingRepo.listPending()).some((p) => p.runId === run.id)) return true
  } else if ((await repos.vrPendingRepo.countPending(run.id)) > 0) {
    return true
  }
  return (await repos.captureChoiceRepo.listOpen(new Date(now.getTime() - CHOICE_TTL_MS))).length > 0
}
