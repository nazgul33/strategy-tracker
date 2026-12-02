import type { ISODate } from '@st/calendar'
import { todayEt } from '../wire/deps'
import { parseBarTickers } from './bar-tickers'
import type { PriceBarStatusRow } from './repo-types'

export interface BarReady { bars30m: 'done' | 'needed'; bars1h: 'done' | 'needed'; held: boolean }

/**
 * What a simulation still needs of a ticker's candles. The 30-minute candles are done when their backfill is marked and either
 * the newest stored candle reaches the last finished trading day or the mark was made today (New York): a ticker the provider has
 * no newer candle for is not asked again the same day. The 1-hour candles are done once their backfill is marked.
 */
export function barReady(
  row: Pick<PriceBarStatusRow, 'backfilled30m' | 'backfilled30mAt' | 'backfilled1h' | 'newestTradeDate30m' | 'held'> | undefined,
  lastFinishedDay: ISODate, today: ISODate,
): BarReady {
  if (row === undefined) return { bars30m: 'needed', bars1h: 'needed', held: false }
  const current = row.newestTradeDate30m !== null && row.newestTradeDate30m >= lastFinishedDay
  const markedToday = row.backfilled30mAt !== null && todayEt(new Date(row.backfilled30mAt)) === today
  return {
    bars30m: row.backfilled30m && (current || markedToday) ? 'done' : 'needed',
    bars1h: row.backfilled1h ? 'done' : 'needed',
    held: row.held,
  }
}

/** The one ticker of a path or a body, upper-cased; null when it is not one ticker by the owner list's rule. */
export function oneBarTicker(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const list = parseBarTickers(raw.trim())
  return list !== null && list.length === 1 && !/[\s,]/.test(raw.trim()) ? list[0]! : null
}
