import type { ISODate } from '@st/core'
import {
  ibCloseAt, ibJudgeTakeProfit, type IbDayBar, type IbOrder, type IbPriceSplit, type IbTakeProfitJudgement,
} from '@st/strategies/infinite-buying'
import { etTime } from '../ny-time'
import type { DayBar } from '../repo-types'
import { candlesAgree, logCandleDrop, type CheckedBar, type PriorClose } from './candle-check'
import { takeProfitSince, type IbSentDayRow } from './sent-orders'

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

/** `candles`: `used` (some candle of the day was given to the engine), `none` (the day has no candle), `dropped` (they disagree with the stored prices). */
export interface DayJudged { orders: IbOrder[] | null; judgement: IbTakeProfitJudgement | null; candles: 'used' | 'none' | 'dropped' }

/**
 * The day's orders (the newest sent row's) and the judgement of their take-profit, from the moment it has been at the broker
 * (`takeProfitSince`). `rows` are the day's sent rows (any order; taken by id), `bars` the
 * stored 30-minute candles (those of other days are left out), `stored` the day's close and high, `priceSplits` as for `dayPrices`.
 * `orders` is null when the newest row cannot be read. A candle's high and close are read in the day's own share basis exactly as the day's high is.
 * The candles are checked against the stored prices (`candlesAgree`, with `before`, the newest stored close dated before the day, for a day with
 * no stored close); a day whose candles disagree is judged as a day with no candle and the drop is logged.
 * The engine is given the daily high, or the close when no high counts: a day with no usable high is judged on its close, as a day with
 * no candle always was; `seen` then says nothing of a high. Without a stored close the day is judged by its candles alone.
 */
export function judgeDay(i: {
  date: ISODate; rows: readonly IbSentDayRow[]; bars: readonly DayBar[]; stored: StoredPrices | undefined; priceSplits: readonly IbPriceSplit[]
  ticker: string; before: PriorClose | null
}): DayJudged {
  const rows = [...i.rows].sort((a, b) => a.id - b.id)
  const newest = rows.at(-1)
  if (newest === undefined || newest.orders === null) return { orders: null, judgement: null, candles: 'none' }
  const own = i.bars.filter((b) => b.tradeDate === i.date).map((b): CheckedBar => ({
    startAt: b.startAt, session: b.session, high: ibCloseAt({ date: i.date, close: b.high }, i.priceSplits, i.date),
    close: ibCloseAt({ date: i.date, close: b.close }, i.priceSplits, i.date),
  }))
  const { close, high } = dayPrices(i.date, i.stored, i.priceSplits)
  const before = i.before === null ? null : { date: i.before.date, close: ibCloseAt({ date: i.before.date, close: i.before.close }, i.priceSplits, i.date) }
  const drop = candlesAgree({ date: i.date, bars: own, close, high, before })
  if (drop !== null) logCandleDrop(i.ticker, i.date, drop)
  const bars = drop !== null ? [] : own.map((b): IbDayBar => ({ startAt: b.startAt, session: b.session, high: b.high }))
  const limit = { fixedAt: takeProfitSince(rows) ?? newest.sentAt, orders: newest.orders }
  const found = ibJudgeTakeProfit({ limit, bars, high: high ?? close, regularOpenAt: regularOpenAt(i.date) })
  const judgement = found !== null && high === null && found.seen?.by === 'day-high' ? { ...found, seen: null } : found
  return { orders: [...newest.orders], judgement, candles: drop !== null ? 'dropped' : own.length > 0 ? 'used' : 'none' }
}
