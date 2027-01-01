import { cycleDue, vrBooks } from '@st/strategies/value-rebalancing'
import { langOf } from '@st/telegram/i18n'
import { outsideMorningWindow } from '../domain/day-window'
import { loadSplitHold } from '../domain/run-split-hold'
import type { TodayAnswer } from '../domain/today-answer'
import { vrSplitsOf } from '../domain/vr/split-read'
import { toEngineFill } from '../domain/vr/view'
import { fetchClose } from './close'
import type { DayDeps } from './day'
import { closeThrough } from './split-hold-step'
import { processVrRun, renderVrCycleMessage } from './vr-day'
import { sendVrNoticeOnce, storedScheduleOf } from './vr-day-notices'

/**
 * After a split answer, the message of the VR run's current cycle again, in the new terms (the ladder and the books read through the
 * answers, the close through them too), recorded as the cycle's message. Nothing is sent, and the answer is false, for a run that is not
 * active, still held or has no cycle, whose newest answer is "no split" while the cycle is not due, or when no close can be read. When the
 * cycle's next step is already due (after "no split" too), the old ladder is not sent: on a trading day between 07:30 and the day's close (`sessionCloseOf`)
 * the morning's step runs instead (`processVrRun`: it rolls the cycle, or holds it and says so, and answers true when it completed), and
 * at any other time nothing is sent and the next morning run rolls.
 */
async function sendVrLadderAgain(deps: DayDeps, runId: number): Promise<boolean> {
  const run = await deps.repos.vrRunRepo.get(runId)
  if (!run || run.status !== 'active') return false
  const today = deps.today()
  const step = await loadSplitHold(deps.repos, { id: run.id, ticker: run.ticker, status: run.status, createdAt: run.createdAt }, today)
  if (step.hold !== null) return false
  const cycle = await deps.repos.vrCycleRepo.latest(run.id)
  if (!cycle) return false
  if (cycleDue(cycle.scheduledStart, today)) {
    if (outsideMorningWindow((deps.now ?? (() => new Date()))(), today) !== null) return false
    return (await processVrRun(deps, run, today)) === 'completed'
  }
  if (step.answers.at(-1)?.kind === 'none') return false
  const fetched = await fetchClose(deps, run.ticker, today)
  if (!fetched) return false
  const [fills, moves] = await Promise.all([deps.repos.vrFillRepo.listForRun(run.id), deps.repos.vrCashRepo.listForRun(run.id)])
  const books = vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(step.answers))
  const schedule = await storedScheduleOf(deps.repos, cycle)
  const text = renderVrCycleMessage({ kind: 'vr-cycle', cycle, books, fills, answers: step.answers, close: closeThrough(fetched, step, today), schedule }, run, langOf(deps.digestLang))
  await sendVrNoticeOnce(deps, run.id, cycle.startDate, 'vr-cycle', text, true)
  return true
}

/** `sendVrLadderAgain` as an answer about today's orders. */
export async function sendVrToday(deps: DayDeps, runId: number): Promise<TodayAnswer> {
  return (await sendVrLadderAgain(deps, runId)) ? { kind: 'sent', same: false } : { kind: 'none', why: 'nothing-due' }
}
