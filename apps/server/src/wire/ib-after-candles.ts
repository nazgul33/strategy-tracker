import type { ISODate } from '@st/calendar'
import { renderIbWaitingAfterCandles } from '@st/telegram/ib'
import { normTicker } from '../db/repos-bars'
import { assumedLinesOf } from '../domain/ib/day-log'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { unsettledWithSent } from '../domain/ib/resend'
import type { IbSendDeps } from '../domain/ib/resend'
import type { IbPlanView } from '../domain/ib/view'
import type { DayDeps } from '../pipeline/day'
import { ibMorningBusy, ibMorningIdle } from '../pipeline/ib-day'
import { notifyDay } from '../pipeline/notify'
import { ibOrdersNotice, sendChangedOrders } from './ib-orders'

const WAITING = 'settle-waiting'

/** True when one of the plan's assumed days is among the gained dates and its take-profit is assumed filled, seen in a candle: the sale the message names. */
const gainedSale = (plan: IbPlanView, dates: ReadonlySet<string>): boolean =>
  plan.assumedDays.some((d) => d.flag === null && dates.has(d.date) && d.rows.some((r) => r.kind === 'take-profit' && r.outcome === 'filled' && r.seen?.by === 'candle'))

/**
 * The message of a run that waits to be settled while orders were sent for its day, once per run and order day (`ib_day_notices`, kind
 * `settle-waiting`, written only when the broadcast recorded a copy): those orders are out at the broker and belong to a cycle that now looks
 * finished. Its head is its own (the skipped-day message's says that no orders were sent); the rest and the buttons are that message's. Told only
 * when a day that gained candles caused the wait (`gainedSale`): a plan that waits for another reason, an unanswered split or a day whose
 * fills the owner took back, is left to the run page. `stillCurrent` is asked right before the message. True when it was told and marked.
 */
async function tellWaiting(run: IbRunRow, deps: DayDeps, read: IbSendDeps, dates: ReadonlySet<string>, stillCurrent: () => boolean): Promise<boolean> {
  const { ibDayNoticeRepo } = deps.repos
  const plan = await unsettledWithSent(run, read)
  if (plan === null || !gainedSale(plan, dates) || (await ibDayNoticeRepo.has(run.id, plan.date, WAITING))) return false
  if (!stillCurrent()) return false
  const view = { runId: run.id, name: run.name, ticker: run.ticker, date: plan.date, ...assumedLinesOf(plan) }
  const text = ibOrdersNotice(run.id, renderIbWaitingAfterCandles(view, deps.digestLang), plan, deps.digestLang)
  const { recorded } = await notifyDay(deps, run.id, text, 'ib-skipped')
  if (recorded < 1) return false
  await ibDayNoticeRepo.put(run.id, plan.date, WAITING)
  return true
}

/**
 * After a candle run that stored candles of past days (`gained`: ticker to the dates, as the collector reported them): for every active
 * Infinite Buying run on such a ticker, the order day's orders are sent again when orders were sent for that day and the order day's final
 * orders now differ from them (`sendChangedOrders` with `onlyReplace`: the message says that it replaces the earlier ones and explains the
 * assumed days). Orders that are the same, a run with none sent for the order day, a blocked plan and a provisional plan are sent nothing, so
 * nothing is ever sent that was not sent before; after 16:00 the order day is the next trading day, for which nothing was sent.
 * When the new judgement leaves the plan waiting to be settled while the day's orders are out, nothing is sent as orders and the owner is
 * told once that day, as the skipped-day message tells a run that waits to be settled, when a day that gained candles shows the sale that ends the cycle.
 * Before it serves any run it waits for a running pass of the 04:30 job (`ibMorningIdle`), so that a replacement never overtakes the morning
 * message it replaces. Returns the number of runs sent orders or told.
 * The run list is read without the lock; each run is read and written under its own lock by the calls above. `stillCurrent` is asked before
 * each run: a job run that hung in the step and was taken over serves no more runs, so that two steps never serve one run at the same time.
 * Never throws; a run that goes wrong is logged and the others go on.
 */
export async function resendAfterCandles(deps: DayDeps, gained: Record<string, ISODate[]>, stillCurrent: () => boolean = () => true): Promise<number> {
  let done = 0
  try {
    const dates = new Map<string, Set<string>>()
    for (const [ticker, days] of Object.entries(gained)) {
      if (days.length > 0) dates.set(normTicker(ticker), new Set([...(dates.get(normTicker(ticker)) ?? []), ...days]))
    }
    if (dates.size === 0) return 0
    const { ibRunRepo, ibDayLogRepo, ibDayNoticeRepo } = deps.repos
    if (!ibRunRepo || !ibDayLogRepo || !ibDayNoticeRepo) return 0
    // A running pass of the 04:30 job has logged a run's orders and may not have sent them yet: a replacement sent now could arrive before
    // them. Waiting is not skipping: the gained days are reported once, and a run skipped here would not be looked at again.
    if (ibMorningBusy()) console.log('[ib-after-candles] a pass of the 04:30 job is running; waiting for it to return before the orders are looked at')
    await ibMorningIdle()
    const read: IbSendDeps = { repos: deps.repos, now: nyNowOf(deps) }
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
    for (const run of (await ibRunRepo.list()).filter((r) => r.status === 'active' && dates.has(normTicker(r.ticker)))) {
      if (!stillCurrent()) {
        console.log('[ib-after-candles] the job run was taken over, no more runs are served')
        break
      }
      try {
        if (await sendChangedOrders(run, deps.digestLang, { ...read, notify }, { onlyReplace: true })) done++
        else if (await tellWaiting(run, deps, read, dates.get(normTicker(run.ticker))!, stillCurrent)) done++
      } catch (e) {
        console.error('[ib-after-candles] run failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-after-candles] step failed:', String(e))
  }
  return done
}
