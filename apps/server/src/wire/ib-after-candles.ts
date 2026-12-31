import type { ISODate } from '@st/calendar'
import { renderIbWaitingAfterCandles } from '@st/telegram/ib'
import { langOf } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { assumedLinesOf } from '../domain/ib/day-log'
import { isSettled } from '../domain/ib/assumed'
import { loadIbParts } from '../domain/ib/load'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { unsettledWithSent } from '../domain/ib/resend'
import type { IbSendDeps } from '../domain/ib/resend'
import { withRunLock } from '../domain/run-lock'
import type { IbPlanView } from '../domain/ib/view'
import type { DayDeps } from '../pipeline/day'
import { notifyDay } from '../pipeline/notify'
import { ibOrdersNotice, sendChangedOrders } from './ib-orders'

const WAITING = 'settle-waiting'

/**
 * True when one of the plan's assumed days is among the gained dates and its take-profit is assumed filled, seen in a candle (or, for a
 * changed daily price, in the day's high): the sale the message names.
 */
const gainedSale = (plan: IbPlanView, dates: ReadonlySet<string>, daily: boolean): boolean =>
  plan.assumedDays.some((d) => d.flag === null && dates.has(d.date) && d.rows.some((r) => r.kind === 'take-profit' && r.outcome === 'filled' && (r.seen?.by === 'candle' || (daily && r.seen?.by === 'day-high'))))

/**
 * True when one of the run's sent days is among the changed `dates`, is from the latest cycle's start, is before the order day and is not
 * settled (`isSettled`): the not-counted-yet day and a day with no close included. The parts are read without the lock.
 */
export async function touchesUnsettled(run: IbRunRow, deps: DayDeps, read: IbSendDeps, dates: ReadonlySet<string>): Promise<boolean> {
  const parts = await loadIbParts(run, deps.repos, orderDay(read.now))
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return false
  return parts.sent.some((s) => dates.has(s.tradeDate) && s.tradeDate >= cycle.startDate && s.tradeDate < parts.assumeBefore && !isSettled(parts, s.tradeDate))
}

/**
 * The message of a run that waits to be settled while orders were sent for its day, once per run and order day (`ib_day_notices`, kind
 * `settle-waiting`, written only when the broadcast recorded a copy): those orders are out at the broker and belong to a cycle that now looks
 * finished. Its head is its own (the skipped-day message's says that no orders were sent); the rest and the buttons are that message's. Told only
 * when a day that gained candles caused the wait (`gainedSale`): a plan that waits for another reason, an unanswered split or a day whose
 * fills the owner took back, is left to the run page. `stillCurrent` is asked right before the message. True when it was told and marked.
 */
async function tellWaiting(run: IbRunRow, deps: DayDeps, read: IbSendDeps, dates: ReadonlySet<string>, stillCurrent: () => boolean, daily: boolean): Promise<boolean> {
  const { ibDayNoticeRepo } = deps.repos
  const plan = await unsettledWithSent(run, read)
  if (plan === null || !gainedSale(plan, dates, daily) || (await ibDayNoticeRepo.has(run.id, plan.date, WAITING))) return false
  if (!stillCurrent()) return false
  const view = { runId: run.id, name: run.name, ticker: run.ticker, date: plan.date, ...assumedLinesOf(plan) }
  const lang = langOf(deps.digestLang)
  const text = ibOrdersNotice(run.id, renderIbWaitingAfterCandles(view, lang), plan, lang)
  const { recorded } = await notifyDay(deps, run.id, text, 'ib-waiting')
  if (recorded < 1) return false
  await withRunLock(run.id, () => ibDayNoticeRepo.put(run.id, plan.date, WAITING))
  return true
}

/**
 * After a candle run that stored candles of past days (`gained`: ticker to the dates, as the collector reported them): for every active
 * Infinite Buying run on such a ticker, the order day's orders are sent again when orders were sent for that day and the order day's final
 * orders now differ from them (`sendChangedOrders` with `onlyReplace`: the message says that it replaces the earlier ones and explains the
 * assumed days). Orders that are the same, a run with none sent for the order day, and a blocked plan (no price of the day stored is one) are sent nothing, so
 * nothing is ever sent that was not sent before; after the day's close (`sessionCloseOf`) the order day is the next trading day, for which nothing was sent.
 * When the new judgement leaves the plan waiting to be settled while the day's orders are out, nothing is sent as orders and the owner is
 * told once that day, as the skipped-day message tells a run that waits to be settled, when a day that gained candles shows the sale that ends the cycle.
 * It does not wait for a running pass of the 04:30 job: a pass has logged its run's orders under the run lock and holds the send turn of
 * that message, so a replacement is logged at once and goes out behind it (`takeSendTurn`). Returns the number of runs sent orders or told.
 * The run list is read without the lock; each run is read and written under its own lock by the calls above. `stillCurrent` is asked before
 * each run: a job run that hung in the step and was taken over serves no more runs, so that two steps never serve one run at the same time.
 * `daily`: the dates are those of daily rows whose close or high changed (`makeDailyChangedHook`): a run is served only when `touchesUnsettled`,
 * and a sale seen in the day's high names the wait as well as one seen in a candle. `runs`: the run list the caller read already (the hook's step
 * reads it once for its withdrawals and this step).
 * Never throws; a run that goes wrong is logged and the others go on.
 */
export async function resendAfterCandles(
  deps: DayDeps, gained: Record<string, ISODate[]>, stillCurrent: () => boolean = () => true, opts: { daily?: boolean; runs?: readonly IbRunRow[] } = {},
): Promise<number> {
  const daily = opts.daily === true
  let done = 0
  try {
    const dates = new Map<string, Set<string>>()
    for (const [ticker, days] of Object.entries(gained)) {
      if (days.length > 0) dates.set(normTicker(ticker), new Set([...(dates.get(normTicker(ticker)) ?? []), ...days]))
    }
    if (dates.size === 0) return 0
    const { ibRunRepo, ibDayLogRepo, ibDayNoticeRepo } = deps.repos
    if (!ibRunRepo || !ibDayLogRepo || !ibDayNoticeRepo) return 0
    const read: IbSendDeps = { repos: deps.repos, ...ibNowOf(deps) }
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
    for (const run of (opts.runs ?? (await ibRunRepo.list())).filter((r) => r.status === 'active' && dates.has(normTicker(r.ticker)))) {
      if (!stillCurrent()) {
        console.log('[ib-after-candles] the job run was taken over, no more runs are served')
        break
      }
      try {
        const own = dates.get(normTicker(run.ticker))!
        if (daily && !(await touchesUnsettled(run, deps, read, own))) continue
        if ((await sendChangedOrders(run, langOf(deps.digestLang), { ...read, notify }, { onlyReplace: true })) !== null) done++
        else if (await tellWaiting(run, deps, read, own, stillCurrent, daily)) done++
      } catch (e) {
        console.error('[ib-after-candles] run failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-after-candles] step failed:', String(e))
  }
  return done
}
