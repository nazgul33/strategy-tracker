import { cycleDue } from '@st/strategies/value-rebalancing'
import { outsideMorningWindow } from '../domain/day-window'
import { openSplitFor } from '../domain/split-open'
import type { NoOrdersWhy, TodayAnswer } from '../domain/today-answer'
import { vrPauseRun } from '../domain/vr/split-read'
import { fetchClose } from './close'
import type { DayDeps } from './day'
import { fillStop, ladderWaits, markLadderWaiting, processVrRun, sendVrLadderAgain } from './vr-day'

const none = (why: NoOrdersWhy): TodayAnswer => ({ kind: 'none', why })

/**
 * The VR run's orders of today again, after a split answer or a Resume: in mid-cycle the ladder of the current cycle (`sendVrLadderAgain`), at any
 * hour. When the cycle's next step is due, the old ladder is not sent: on a trading day between 07:30 and the day's close the morning's step
 * runs instead (`processVrRun`), unless the fill rule keeps it back (`fillStop`), and at any other time the next morning run rolls, as it
 * opens the first cycle of a run that has none (`step-due`). Nothing goes out for a run that is not active (`inactive`) or has an open split
 * (`split-open`). `owed`: the caller's answer or Resume owes a ladder, so one whose mark is gone by now is out.
 */
export async function sendVrToday(deps: DayDeps, runId: number, owed = false): Promise<TodayAnswer> {
  const { repos } = deps
  const today = deps.today()
  // Read first: a ladder another caller sends from here on is the one.
  const waited = owed || await ladderWaits(repos, runId)
  const run = await repos.vrRunRepo.get(runId)
  if (!run || run.status !== 'active') return none('inactive')
  const splitIsOpen = async () => (await openSplitFor(repos, vrPauseRun(run), today)).open !== null
  if (await splitIsOpen()) return none('split-open')
  const cycle = await repos.vrCycleRepo.latest(run.id)
  if (!cycle) return none('step-due')
  if (!cycleDue(cycle.scheduledStart, today)) return sendVrLadderAgain(deps, run, today, waited)
  if (outsideMorningWindow((deps.now ?? (() => new Date()))(), today) !== null) return none('step-due')
  // No mark for a fill: the next morning rolls.
  const { stop } = await fillStop(repos, run, today)
  if (stop) return stop
  // A due step waits for the record or a close like a ladder; the mark has the recorder's step send it then.
  const wait = async (why: NoOrdersWhy) => {
    await markLadderWaiting(repos, run.id)
    return none(why)
  }
  if ((await repos.priceSplitPendingRepo.list(run.ticker)).length > 0) return wait('prices-pending')
  if (!(await fetchClose(deps, run.ticker, today))) return wait('no-close')
  if ((await processVrRun(deps, run, today)) === 'failed') return none('failed')
  if ((await repos.vrCycleRepo.latest(run.id))!.seq > cycle.seq) return { kind: 'sent', same: false }
  // The step's close fetch can record a split, which stops it. A step held by waiting screenshot fills says so itself and comes with a later morning.
  return none((await splitIsOpen()) ? 'split-open' : 'step-due')
}
