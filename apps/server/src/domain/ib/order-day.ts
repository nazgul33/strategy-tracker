import type { ISODate } from '@st/core'
import { isTradingDay, nextTradingDay, prevTradingDay } from '@st/calendar'
import { etTime, todayEt } from '../../wire/deps'

export interface NyNow { today: ISODate; time: string }
export const IB_SESSION_END = '16:00'

// One instant when a clock is injected; otherwise today first, so a skew across midnight can only make the date older.
export function nyNowOf(deps: { today: () => string; now?: () => Date }): NyNow {
  if (deps.now) {
    const at = deps.now()
    return { today: todayEt(at), time: etTime(at) }
  }
  const today = deps.today()
  return { today, time: etTime(new Date()) }
}

/** The trading day whose orders the page shows: today until the close, then the next trading day. */
export function orderDay(now: NyNow): ISODate {
  return isTradingDay(now.today) && now.time < IB_SESSION_END ? now.today : nextTradingDay(now.today)
}

/** The default date of a new fill: today once its close has passed, otherwise the last trading day before today. */
export function fillDay(now: NyNow): ISODate {
  return isTradingDay(now.today) && now.time >= IB_SESSION_END ? now.today : prevTradingDay(now.today)
}

/** First day with no orders when the owner pauses now. */
export function pauseFrom(now: NyNow, morningSentToday: boolean): ISODate {
  return isTradingDay(now.today) && !morningSentToday ? now.today : nextTradingDay(now.today)
}
