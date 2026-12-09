import type { NyNow } from '../src/domain/ib/order-day'
import { etTime, todayEt } from '../src/domain/ny-time'

/** The read clock of a New York wall time: `at` is that time in epoch seconds (UTC−4 first, then UTC−5: the offset under which New York reads `time`). */
export function nyNow(today: string, time: string): NyNow {
  for (const offset of [4, 5]) {
    const at = Date.parse(`${today}T${time}:00Z`) / 1000 + offset * 3600
    const date = new Date(at * 1000)
    if (todayEt(date) === today && etTime(date) === time) return { today, time, at }
  }
  throw new Error(`nyNow: ${today} ${time} is not a New York wall time`)
}
