import { isTradingDay, type ISODate } from '@st/calendar'
import { dayStateOf } from '../domain/ib/day-plan'
import { ibNowOf, MORNING_PASS_AT } from '../domain/ib/order-day'
import { sessionCloseOf } from '../domain/ib/session-close'
import type { SplitPauseDeps } from '../domain/split-pause-types'
import type { NoOrdersWhy, TodayAnswer } from '../domain/today-answer'
import { sendIbDays } from './ib-waiting-send'

const none = (why: NoOrdersWhy): TodayAnswer => ({ kind: 'none', why })

/** Why the day is not to be fixed again, or null when it is still open. */
async function dayDone(deps: SplitPauseDeps, runId: number, today: ISODate): Promise<TodayAnswer | null> {
  const mark = await deps.repos.ibDayCancelRepo.get(runId, today)
  if (mark?.by.cause === 'pause') return none('own-pause')
  // A day a split voided stays void.
  if (mark !== null) return none('nothing-due')
  const state = await dayStateOf(deps.repos, runId, today)
  return state.limit || state.close ? none('already-out') : null
}

/**
 * The day's orders of one active IB run, after an answer or a Resume: sent at once when the day takes orders and has a price of today
 * (`sendIbDays`, also when no pass has served the run yet); without a price the next pass sends them. A day that went out is final.
 */
export async function sendIbToday(deps: SplitPauseDeps, runId: number): Promise<TodayAnswer> {
  const { repos } = deps
  const run = await repos.ibRunRepo.get(runId)
  if (run?.status !== 'active') return none('inactive')
  const { now } = ibNowOf(deps)
  if (!isTradingDay(now.today)) return none('not-trading')
  // A day is fixed once, from the first pass on.
  if (now.time < MORNING_PASS_AT) return none('before-morning')
  if (now.time >= sessionCloseOf(now.today)) return none('after-close')
  const done = await dayDone(deps, runId, now.today)
  if (done !== null) return done
  if ((await repos.priceSplitPendingRepo.list(run.ticker)).length > 0) return none('prices-pending')
  if ((await sendIbDays(deps, run.ticker, [run], 'a resumed run')).has(runId)) return { kind: 'sent', same: false }
  // The price look may have paused the run, and another sender may have fixed the day meanwhile.
  if ((await repos.ibRunRepo.get(runId))?.status !== 'active') return none('inactive')
  const meanwhile = await dayDone(deps, runId, now.today)
  if (meanwhile !== null) return meanwhile
  return none((await repos.ibRefPriceRepo.get(run.ticker, now.today)) === null ? 'no-price' : 'nothing-due')
}
