import type { ISODate } from '@st/core'
import { addDays, isTradingDay, prevTradingDay } from '@st/calendar'
import type { OrderState, PlatformSession, ReservationState } from '@st/brokers'
import { todayEt } from '../ny-time'

export interface AccountRead { orders: OrderState[]; reservations: ReservationState[]; day: ISODate }

/** The most days a sync reads back. */
export const MAX_READ_BACK_DAYS = 7
/** The reservations read covers New York [D-14, D+1]. */
const RESERVATION_BACK_DAYS = 14

/**
 * A US session spans two Korean dates, so a sync reads today's list and the history from `from` to the day after `day`;
 * one row is kept per order date and number, today's row first (only it carries the fee).
 */
export async function readAccount(
  session: Pick<PlatformSession, 'todayOrders' | 'ordersBetween' | 'reservations'>, day: ISODate, from: ISODate,
): Promise<AccountRead> {
  const next = addDays(day, 1)
  const today = await session.todayOrders()
  const history = await session.ordersBetween(from, next)
  const reservations = await session.reservations(addDays(day, -RESERVATION_BACK_DAYS), next)
  const seen = new Set<string>()
  const orders: OrderState[] = []
  for (const o of [...today, ...history]) {
    const key = `${o.ref.orderDate}|${o.ref.orderNo}`
    if (seen.has(key)) continue
    seen.add(key)
    orders.push(o)
  }
  return { orders, reservations, day }
}

/** The start of the history read: the trading day before, or the oldest open order when older, at most 7 days back; a start-up reads 7 days back. */
export function readFrom(day: ISODate, oldestOpen: ISODate | null, reason: 'sweep' | 'startup'): ISODate {
  const floor = addDays(day, -MAX_READ_BACK_DAYS)
  if (reason === 'startup') return floor
  const before = prevTradingDay(day)
  const from = oldestOpen !== null && oldestOpen < before ? oldestOpen : before
  return from < floor ? floor : from
}

/** The latest New York trading day on or before the instant. */
export function sessionDayOf(nowMs: number): ISODate {
  const today = todayEt(new Date(nowMs))
  return isTradingDay(today) ? today : prevTradingDay(today)
}
