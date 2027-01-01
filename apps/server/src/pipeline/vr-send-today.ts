import { cycleDue } from '@st/strategies/value-rebalancing'
import { outsideMorningWindow } from '../domain/day-window'
import { openSplitFor } from '../domain/split-open'
import type { NoOrdersWhy, TodayAnswer } from '../domain/today-answer'
import { stopForFills } from '../domain/today-fills'
import { vrPauseRun } from '../domain/vr/split-read'
import type { DayDeps } from './day'
import { ladderMustWait, processVrRun, sendVrLadderAgain } from './vr-day'

const none = (why: NoOrdersWhy): TodayAnswer => ({ kind: 'none', why })

/**
 * The VR run's orders of today again, after a split answer or a Resume: in mid-cycle the ladder of the current cycle (`sendVrLadderAgain`), at any
 * hour. When the cycle's next step is due, the old ladder is not sent: on a trading day between 07:30 and the day's close the morning's step
 * runs instead (`processVrRun`), and at any other time the next morning run rolls. Nothing for a run that is not active or has an open split.
 */
export async function sendVrToday(deps: DayDeps, runId: number): Promise<TodayAnswer> {
  const { repos } = deps
  const today = deps.today()
  const run = await repos.vrRunRepo.get(runId)
  if (!run || run.status !== 'active' || (await openSplitFor(repos, vrPauseRun(run), today)).open !== null) return none('inactive')
  const cycle = await repos.vrCycleRepo.latest(run.id)
  if (!cycle) return none('nothing-due')
  if (!cycleDue(cycle.scheduledStart, today)) return sendVrLadderAgain(deps, run, today)
  if (outsideMorningWindow((deps.now ?? (() => new Date()))(), today) !== null) return none('step-due')
  // A due step waits for the record like a ladder; the mark has the recorder's step send it then.
  if ((await repos.priceSplitPendingRepo.list(run.ticker)).length > 0) return ladderMustWait(repos, run.id, none('prices-pending'))
  if ((await stopForFills(repos, vrPauseRun(run), today)).stop === 'deleted-fills') return none('deleted-fills')
  if ((await processVrRun(deps, run, today)) === 'failed') return none('failed')
  // A step held by waiting screenshot fills says so itself and comes with a later morning.
  return (await repos.vrCycleRepo.latest(run.id))!.seq > cycle.seq ? { kind: 'sent', same: false } : none('step-due')
}
