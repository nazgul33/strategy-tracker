import type { ISODate } from '@st/core'
import { addDays, isTradingDay, prevTradingDay } from '@st/calendar'
import type { OrderState, PlatformSession, ReservationState } from '@st/brokers'
import { etTime, todayEt } from '../ny-time'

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

/**
 * The start of the history read: the earliest of the trading day before, the oldest open order and the day of the last good read, at most 7 days
 * back; a start-up reads 7 days back.
 */
export function readFrom(day: ISODate, oldestOpen: ISODate | null, reason: 'sweep' | 'startup', lastRead: ISODate | null): ISODate {
  const floor = addDays(day, -MAX_READ_BACK_DAYS)
  if (reason === 'startup') return floor
  let from = prevTradingDay(day)
  for (const d of [oldestOpen, lastRead]) if (d !== null && d < from) from = d
  return from < floor ? floor : from
}

/** The latest New York trading day on or before the instant. */
export function sessionDayOf(nowMs: number): ISODate {
  const today = todayEt(new Date(nowMs))
  return isTradingDay(today) ? today : prevTradingDay(today)
}

/** A trading day's session counts as begun from this New York time (pre-market). */
const SESSION_BEGINS = '04:00'

/** The day whose orders the panel lists: the latest New York trading day whose session has begun; before 04:00 and on a non-trading day, the trading day before. */
export function panelDayOf(nowMs: number): ISODate {
  const at = new Date(nowMs)
  const today = todayEt(at)
  return isTradingDay(today) && etTime(at) >= SESSION_BEGINS ? today : prevTradingDay(today)
}
