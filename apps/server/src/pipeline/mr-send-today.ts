import { outsideMorningWindow } from '../domain/day-window'
import { loadSplitHold } from '../domain/run-split-hold'
import { withRunLock } from '../domain/run-lock'
import type { TodayAnswer } from '../domain/today-answer'
import { fetchCheckedClose } from './close'
import type { DayDeps } from './day'
import { computeAndSave, sendDigest } from './mr-day-plan'
import { closeThrough } from './split-hold-step'

/** The day the orders of the run were planned after an answer, or why nothing was: the market was closed, the morning job is still to run or the day's close has passed, the run is still held, not active or has no close, or the answer left the orders as they were. */
type AfterAnswer = 'planned' | 'after-close' | 'not-trading' | 'before-morning' | 'held' | 'inactive' | 'no-close' | 'unchanged'

/**
 * After a split answer, the day's orders of a mean reversion run in the new terms, as the morning plan sends them. Only on a trading day from
 * 07:30 (before it the morning job plans) to the day's close (`sessionCloseOf`). Under the run lock: the run's `open` orders dated today are cancelled (reason
 * `split`) and the day is planned from the stored state and the close read through the answers, the buckets aged to today as the morning
 * does (a derived age, so the morning's own ageing is not repeated). A "no split" answer leaves existing orders as
 * they are. The digest is sent after the lock is let go.
 */
async function planMrToday(deps: DayDeps, runId: number): Promise<AfterAnswer> {
  const today = deps.today()
  const closed = outsideMorningWindow((deps.now ?? (() => new Date()))(), today)
  if (closed !== null) return closed
  const listed = await deps.repos.runRepo.get(runId)
  if (!listed || listed.status !== 'active') return 'inactive'
  const checked = await fetchCheckedClose(deps, listed, today)
  if (!checked) return 'no-close'
  const planned = await withRunLock(runId, async () => {
    const run = await deps.repos.runRepo.get(runId)
    if (!run || run.status !== 'active') return 'inactive' as const
    const step = await loadSplitHold(deps.repos, { id: run.id, ticker: run.ticker, status: run.status, createdAt: run.createdAt }, today)
    if (step.hold !== null) return 'held' as const
    const todays = await deps.repos.orderRepo.listForRun(run.id, today)
    // `answers` is in day order, so the last is the newest split's answer, the one this call follows; "no split" changes nothing to re-plan
    if (todays.length > 0 && step.answers.at(-1)?.kind === 'none') return 'unchanged' as const
    for (const o of todays) if (o.status === 'open') await deps.repos.orderRepo.setStatus(o.id, 'cancelled', 'split')
    return { run, day: await computeAndSave(deps, run, today, closeThrough(checked, step, today).close) }
  })
  if (typeof planned === 'string') return planned
  await sendDigest(deps, planned.run, today, planned.day, checked.closeDate)
  return 'planned'
}

/** `planMrToday` as an answer about today's orders. */
export async function sendMrToday(deps: DayDeps, runId: number): Promise<TodayAnswer> {
  const did = await planMrToday(deps, runId)
  if (did === 'planned') return { kind: 'sent', same: false }
  if (did === 'unchanged') return { kind: 'none', why: 'already-out' }
  return { kind: 'none', why: did === 'held' ? 'inactive' : did }
}
