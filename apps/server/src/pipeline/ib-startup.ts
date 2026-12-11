import { isTradingDay, type ISODate } from '@st/calendar'
import { nyNowOf } from '../domain/ib/order-day'
import { passKindAt, retryUntilOf } from '../domain/ib/session-close'
import { etTime, todayEt } from '../domain/ny-time'
import { SPLIT_CALENDAR_READ_AT } from '../domain/split-calendar-read'
import type { DayDeps } from './day'
import { ibMorningBusy, runIbMorning, type IbMorningResult } from './ib-day'
import { runSplitCalendar } from './split-calendar'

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

/** `outside`: no pass for this moment (closed day, before 04:30, from the cutoff on); `busy`: a pass of the job is running. */
export type IbStartupResult = 'outside' | 'busy' | IbMorningResult

const START_FROM = '04:30'
const EARLY_UNTIL = '07:00'
const FIRST_READ_SLOT = '04:15'
const SECOND_READ_SLOT = '12:15'

/**
 * True when the stored read time of the split calendar is missing, is not a time, or (as New York date and 'HH:MM') is before the latest
 * read slot passed today: '12:15' when `time` is from '12:15', else '04:15' (the start-up window ends before the 20:15 read).
 */
export function calendarBehind(readAt: string | undefined, today: ISODate, time: string): boolean {
  const at = readAt === undefined ? NaN : Date.parse(readAt)
  if (Number.isNaN(at)) return true
  const read = new Date(at)
  const day = todayEt(read)
  if (day !== today) return day < today
  return etTime(read) < (time >= SECOND_READ_SLOT ? SECOND_READ_SLOT : FIRST_READ_SLOT)
}

/** The calendar read the pass waits for when the last one is older than the latest slot passed; a failure is logged and the pass goes on. */
async function readCalendarFirst(deps: DayDeps, today: ISODate, time: string): Promise<void> {
  const calendar = deps.splitCalendar
  if (!calendar) return
  try {
    if (calendarBehind((await calendar.settings.getAll())[SPLIT_CALENDAR_READ_AT], today, time)) await runSplitCalendar(deps)
  } catch (e) {
    console.error('ib morning (start-up): the calendar read first failed:', String(e))
  }
}

/**
 * The pass of a start-up (`main`, after `startJobs`, not awaited): on a trading day with New York time from 04:30 to before the day's final
 * slot (so before the cutoff, `retryUntilOf`), unless a pass of the job runs (`ibMorningBusy`). When the stored calendar read is behind
 * (`calendarBehind`) the read runs and is awaited first, so that the pass does not plan on yesterday's list; then one pass, `early` before
 * 07:00, else `retry`. Never `final`: the final message is the cron's, sent once. A cron slot that fires during the read overlaps the pass,
 * which is safe (one sent row and one skipped row a day, written under the run lock after a fresh check). Logs a pass it ran and never rejects.
 * From 04:15 to before 04:30 (a start-up that missed the 04:15 read) it makes that read when it is behind, awaits it and answers `outside`:
 * the 04:30 cron then plans on today's list.
 */
export async function runIbStartupPass(deps: DayDeps, log: (msg: string) => void = () => {}): Promise<IbStartupResult> {
  try {
    const today = deps.today()
    const { time } = nyNowOf(deps)
    if (!isTradingDay(today) || time < FIRST_READ_SLOT || time >= retryUntilOf(today)) return 'outside'
    if (time < START_FROM) {
      await readCalendarFirst(deps, today, time)
      return 'outside'
    }
    const early = time < EARLY_UNTIL
    if (!early && passKindAt(today, time) !== 'retry') return 'outside'
    if (ibMorningBusy()) return 'busy'
    await readCalendarFirst(deps, today, time)
    const res = await runIbMorning(deps, { kind: early ? 'early' : 'retry' })
    log(`ib morning (start-up): ${ibMorningLine(res)}`)
    return res
  } catch (e) {
    log(`ib morning (start-up) error: ${String(e)}`)
    return { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 1 }
  }
}

/** The cron's log text: a string result as is, counts as `${sent} sent, ${paused} paused, ${skipped} skipped, ${waiting} waiting, ${failed} failed`. */
export function ibMorningLine(res: IbMorningResult): string {
  return typeof res === 'string' ? res : `${res.sent} sent, ${res.paused} paused, ${res.skipped} skipped, ${res.waiting} waiting, ${res.failed} failed`
}
