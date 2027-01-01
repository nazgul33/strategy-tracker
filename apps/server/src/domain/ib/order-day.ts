import type { ISODate } from '@st/core'
import { dayInfo, isTradingDay, nextTradingDay, prevTradingDay } from '@st/calendar'
import { etTime, todayEt } from '../ny-time'

/** `at`: the same instant in whole epoch seconds; a row written under this clock and no `clock` of its own is stamped with it. */
export interface NyNow { today: ISODate; time: string; at: number }
export const IB_SESSION_END = '16:00'
/** The 04:30 New York of the morning pass. */
export const MORNING_PASS_AT = '04:30'

// One instant when a clock is injected; otherwise today first, so a skew across midnight can only make the date older.
export function nyNowOf(deps: { today: () => string; now?: () => Date }): NyNow {
  if (deps.now) {
    const at = deps.now()
    return { today: todayEt(at), time: etTime(at), at: Math.floor(at.getTime() / 1000) }
  }
  const today = deps.today()
  const real = new Date()
  return { today, time: etTime(real), at: Math.floor(real.getTime() / 1000) }
}

/** The read clock and the writer's clock from one source; `clock` answers whole epoch seconds each time it is called. */
export function ibNowOf(deps: { today: () => string; now?: () => Date }): { now: NyNow; clock: () => number } {
  return { now: nyNowOf(deps), clock: () => Math.floor((deps.now ? deps.now() : new Date()).getTime() / 1000) }
}

/** 'HH:MM' New York: the day's early close when the calendar has one, else the regular 16:00 (`IB_SESSION_END`). */
export function sessionCloseOf(day: ISODate): string {
  return dayInfo(day).earlyCloseET ?? IB_SESSION_END
}

/** The trading day whose orders the page shows: today until its close (`sessionCloseOf`), then the next trading day. */
export function orderDay(now: NyNow): ISODate {
  return isTradingDay(now.today) && now.time < sessionCloseOf(now.today) ? now.today : nextTradingDay(now.today)
}

/** The default date of a new fill: today once its close (`sessionCloseOf`) has passed, otherwise the last trading day before today. */
export function fillDay(now: NyNow): ISODate {
  return isTradingDay(now.today) && now.time >= sessionCloseOf(now.today) ? now.today : prevTradingDay(now.today)
}

/** First day with no orders when the owner pauses now: today until its close, and after it while the day's close part is not fixed. */
export function pauseFrom(now: NyNow, closeFixedToday: boolean): ISODate {
  const today = isTradingDay(now.today) && (now.time < sessionCloseOf(now.today) || !closeFixedToday)
  return today ? now.today : nextTradingDay(now.today)
}
