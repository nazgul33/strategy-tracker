import { isTradingDay } from '@st/calendar'
import { langOf } from '@st/telegram/i18n'
import { MORNING_PASS_AT, ibNowOf, orderDay } from '../domain/ib/order-day'
import { sessionCloseOf } from '../domain/ib/session-close'
import { sendChangedOrders } from '../wire/ib-orders'
import type { DayDeps } from './day'

/** `outside`: no check for this moment (closed day, before 04:30, from the day's close on); `sent`: the runs whose changed orders were sent again. */
export type IbStartupResendResult = 'outside' | { sent: number }

/**
 * The check after a start-up (`main`, after `runIbStartupPass` has returned, whatever it answered; not awaited): on a trading day with New
 * York time from `MORNING_PASS_AT` to before the day's close (`sessionCloseOf`, 13:00 on an early-close day) and the order day being today,
 * every active Infinite Buying run, one after the other, is sent the orders that replace the ones sent today when the final plan now differs
 * from them (`sendChangedOrders` with `onlyReplace`: nothing for a run with none sent today, a blocked plan (no price of the day is one) or orders
 * that are the same). It catches what changed while the server was down: a fill or a stored price that no after-step saw. A run that throws is
 * logged and the others go on. It takes no lock itself (the sender takes each run's own, and its message waits behind a running pass's
 * message by the send turn) and never awaits `ibMorningIdle`. Logs `ib orders (start-up check): ${sent} sent again`; never rejects.
 */
export async function runIbStartupResend(deps: DayDeps, log: (msg: string) => void = () => {}): Promise<IbStartupResendResult> {
  try {
    const { now, clock } = ibNowOf(deps)
    if (!isTradingDay(now.today) || now.time < MORNING_PASS_AT || now.time >= sessionCloseOf(now.today) || orderDay(now) !== now.today) return 'outside'
    const { ibRunRepo, ibDayLogRepo } = deps.repos
    if (!ibRunRepo || !ibDayLogRepo) return 'outside'
    let sent = 0
    for (const run of (await ibRunRepo.list()).filter((r) => r.status === 'active')) {
      try {
        const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
        if ((await sendChangedOrders(run, langOf(deps.digestLang), { repos: deps.repos, now, clock, notify }, { onlyReplace: true })) !== null) sent++
      } catch (e) {
        console.error('ib orders (start-up check) run failed:', { runId: run.id }, String(e))
      }
    }
    log(`ib orders (start-up check): ${sent} sent again`)
    return { sent }
  } catch (e) {
    console.error('ib orders (start-up check) failed:', String(e))
    return { sent: 0 }
  }
}
