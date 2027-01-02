import type { ISODate } from '@st/core'
import { sessionCloseOf } from './order-day'

/** The kind of a morning pass: `early` before 07:00 (04:30, 05:00, 06:00), `retry` from 07:00, `final` the last one of the day. */
export type IbPassKind = 'early' | 'retry' | 'final'

const FINAL_SLOT_MAX = '15:00'

const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
const hhmmOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const halfHourOf = (hhmm: string): string => hhmmOf(minutesOf(hhmm) - (minutesOf(hhmm) % 30))

export { sessionCloseOf }

/** One hour before `sessionCloseOf(day)`: '15:00', or '12:00' before a 13:00 close. */
export function retryUntilOf(day: ISODate): string {
  return hhmmOf(minutesOf(sessionCloseOf(day)) - 60)
}

/**
 * The kind of a retry slot (from 07:00): the slot is the time floored to the half hour; the last one is the cutoff floored to the half hour,
 * never later than 15:00. A later slot is `over`, the last one `final`, any earlier one `retry`.
 */
export function passKindAt(day: ISODate, time: string): 'retry' | 'final' | 'over' {
  const slot = halfHourOf(time)
  const cutoff = halfHourOf(retryUntilOf(day))
  const last = cutoff < FINAL_SLOT_MAX ? cutoff : FINAL_SLOT_MAX
  if (slot > last) return 'over'
  return slot === last ? 'final' : 'retry'
}

/** The time of `day`'s last pass while one is still to come (it asks again for a price that blocks), else null. */
export function askAgainUntil(day: ISODate, time: string): string | null {
  return passKindAt(day, time) === 'retry' ? retryUntilOf(day) : null
}
