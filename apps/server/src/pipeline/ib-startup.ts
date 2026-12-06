import { isTradingDay } from '@st/calendar'
import { nyNowOf } from '../domain/ib/order-day'
import { passKindAt } from '../domain/ib/session-close'
import type { DayDeps } from './day'
import { runIbMorning, type IbMorningResult } from './ib-day'

/**
 * The pass of a slot from 07:00 (`0,30 7-14` and `15:00`): its kind comes from the job's clock and the day's cutoff (`passKindAt`).
 * `closed` on a day the market is shut; `over` after the cutoff (no request, no run served, no pass registered).
 */
export async function runIbSlot(deps: DayDeps): Promise<IbMorningResult> {
  const today = deps.today()
  if (!isTradingDay(today)) return 'closed'
  const kind = passKindAt(today, nyNowOf(deps).time)
  if (kind === 'over') return 'over'
  return runIbMorning(deps, { kind })
}

/** The cron's log text: a string result as is, counts as `${sent} sent, ${paused} paused, ${skipped} skipped, ${failed} failed`. */
export function ibMorningLine(res: IbMorningResult): string {
  return typeof res === 'string' ? res : `${res.sent} sent, ${res.paused} paused, ${res.skipped} skipped, ${res.failed} failed`
}
