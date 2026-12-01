import type { ISODate } from '@st/core'
import {
  ibCloseAt, ibJudgedOrders, ibJudgeTakeProfit, type IbDayBar, type IbOrder, type IbPriceSplit, type IbSentDay, type IbTakeProfitJudgement,
} from '@st/strategies/infinite-buying'
import { etTime } from '../../wire/deps'
import type { DayBar } from '../repo-types'
import type { IbSentDayRow } from './sent-orders'

interface StoredPrices { close: bigint; high: bigint | null }

/**
 * A day's stored close and high read in the day's own share basis, null when not stored. A stored high below the day's close is not a high: null.
 * The one reading the assumption and the labels of waiting screenshot fills share.
 */
export function dayPrices(
  date: ISODate, stored: StoredPrices | undefined, priceSplits: readonly IbPriceSplit[],
): { close: bigint | null; high: bigint | null } {
  const at = (price: bigint): bigint => ibCloseAt({ date, close: price }, priceSplits, date)
  const close = stored === undefined ? null : at(stored.close)
  const storedHigh = stored === undefined || stored.high === null ? null : at(stored.high)
  const high = storedHigh !== null && close !== null && storedHigh >= close ? storedHigh : null
  return { close, high }
}

/**
 * Epoch seconds of 09:30 New York on `date`. It is 13:30 UTC in summer time and 14:30 UTC in winter time; the one that reads 09:30 in New York
 * is the open. The clocks change on a Sunday at 02:00, never between a trading day's open and its date, and a half day opens at 09:30 too.
 * It does not come from the day's stored candles: a missing first candle would move it.
 */
function regularOpenAt(date: ISODate): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  for (const hour of [13, 14]) {
    const at = Date.UTC(y, m - 1, d, hour, 30)
    if (etTime(new Date(at)) === '09:30') return at / 1000
  }
  throw new Error(`no 09:30 New York on ${date}`)
}

export interface DayJudged { orders: IbOrder[] | null; judgement: IbTakeProfitJudgement | null }

/**
 * The day's orders as judged, and the take-profit judgement they carry. `rows` are the day's sent rows (any order; taken by id), `bars` the
 * stored 30-minute candles (those of other days are left out), `stored` the day's close and high, `priceSplits` as for `dayPrices`.
 * `orders` is null when the newest row cannot be read. A candle's high is read in the day's own share basis exactly as the day's high is.
 * The engine is given the daily high, or the close when no high counts: a day with no usable high is judged on its close, as a day with
 * no candle always was; `seen` then says nothing of a high. Without a stored close the day is judged by its candles alone.
 */
export function judgeDay(i: {
  date: ISODate; rows: readonly IbSentDayRow[]; bars: readonly DayBar[]; stored: StoredPrices | undefined; priceSplits: readonly IbPriceSplit[]
}): DayJudged {
  const rows = [...i.rows].sort((a, b) => a.id - b.id).map((r): IbSentDay => ({ sentAt: r.sentAt, cycleSeq: r.cycleSeq, orders: r.orders }))
  const newest = rows.at(-1)
  if (newest === undefined || newest.orders === null) return { orders: null, judgement: null }
  const bars = i.bars.filter((b) => b.tradeDate === i.date).map((b): IbDayBar => ({
    startAt: b.startAt, session: b.session, high: ibCloseAt({ date: i.date, close: b.high }, i.priceSplits, i.date),
  }))
  const { close, high } = dayPrices(i.date, i.stored, i.priceSplits)
  const found = ibJudgeTakeProfit({ rows, bars, high: high ?? close, regularOpenAt: regularOpenAt(i.date) })
  const judgement = found !== null && high === null && found.seen?.by === 'day-high' ? { ...found, seen: null } : found
  return { orders: ibJudgedOrders(rows, judgement), judgement }
}
