import { isTradingDay, type ISODate } from '@st/calendar'
import { sessionCloseOf } from './ib/order-day'
import { etTime } from './ny-time'

const MORNING_JOB = '07:30'

/** Why `today` is no time for a job that stands in for the morning one: the market is closed, or it is before 07:30 or from the day's close (`sessionCloseOf`: 16:00 New York, 13:00 on an early-close day); null inside the window. */
export function outsideMorningWindow(now: Date, today: ISODate): 'not-trading' | 'after-close' | 'before-morning' | null {
  if (!isTradingDay(today)) return 'not-trading'
  const time = etTime(now)
  if (time >= sessionCloseOf(today)) return 'after-close'
  if (time < MORNING_JOB) return 'before-morning'
  return null
}
