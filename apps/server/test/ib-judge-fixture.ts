import type { ISODate } from '@st/core'
import type { IbStoredDay } from '../src/domain/ib/day-plan'
import { takeProfitSince, type IbSentMoment } from '../src/domain/ib/sent-orders'
import { storedDayOfOrders } from './ib-fakes'

export type SentRow = IbSentMoment & { id: number }

/** A day as the backfill stores its sent rows: the orders of the newest row by id, the limit part fixed at `takeProfitSince`. */
export function storedDayOfRows(date: ISODate, rows: readonly SentRow[]): IbStoredDay {
  const sorted = [...rows].sort((a, b) => a.id - b.id)
  const newest = sorted.at(-1)
  if (newest === undefined) return storedDayOfOrders(date, null)
  return storedDayOfOrders(date, newest.orders, newest.cycleSeq, takeProfitSince(sorted) ?? newest.sentAt)
}
