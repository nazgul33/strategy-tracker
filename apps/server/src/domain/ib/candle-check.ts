import type { ISODate } from '@st/core'
import { differs } from '../../market/price-bar-terms'
import { etTime } from '../ny-time'
import { sessionCloseOf } from './session-close'

/** A stored 30-minute candle in the day's own share basis. */
export interface CheckedBar { startAt: number; session: 'pre' | 'regular' | 'post'; high: bigint; close: bigint }
/** The newest stored close dated before a day, in that day's basis. */
export interface PriorClose { date: ISODate; close: bigint }
export type CandleDrop =
  | { reason: 'high'; stored: bigint; candle: bigint }
  | { reason: 'close'; stored: bigint; candle: bigint }
  | { reason: 'terms'; stored: bigint; candle: bigint }
  | { reason: 'before'; date: ISODate; stored: bigint; candle: bigint }

export const DROP_LOG_LIMIT = 1_000

const hhmmMinutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
const absDiff = (a: bigint, b: bigint): bigint => (a < b ? b - a : a - b)

/** The 30-minute candle that ends the day's regular session: the regular one starting 30 minutes before `sessionCloseOf(date)`. */
function lastRegular(date: ISODate, bars: readonly CheckedBar[]): CheckedBar | undefined {
  const start = hhmmMinutes(sessionCloseOf(date)) - 30
  return bars.findLast((b) => b.session === 'regular' && hhmmMinutes(etTime(new Date(b.startAt * 1000))) === start)
}

/**
 * Whether a day's candles agree with its stored prices, all in the day's own basis; null when they do (or there is no candle), else the first
 * test that fails. A: the regular candles' highest high is at most 2% above the stored high (only with a stored high and a regular candle).
 * B: the last regular candle's close is within 2% of the stored close. C: no candle's close of any session differs from the stored close by a
 * change of terms (`differs`). With no stored close, only `before`: no candle's close differs from the previous close.
 */
export function candlesAgree(i: {
  date: ISODate; bars: readonly CheckedBar[]; close: bigint | null; high: bigint | null; before: PriorClose | null
}): CandleDrop | null {
  const bars = [...i.bars].sort((a, b) => a.startAt - b.startAt)
  if (bars.length === 0) return null
  if (i.close === null) {
    if (i.before === null) return null
    const odd = bars.find((b) => differs(i.before!.close, b.close))
    return odd === undefined ? null : { reason: 'before', date: i.before.date, stored: i.before.close, candle: odd.close }
  }
  const regular = bars.filter((b) => b.session === 'regular')
  if (i.high !== null && regular.length > 0) {
    const top = regular.reduce((m, b) => (b.high > m ? b.high : m), 0n)
    if (top * 50n > i.high * 51n) return { reason: 'high', stored: i.high, candle: top }
  }
  const last = lastRegular(i.date, bars)
  if (last !== undefined && absDiff(last.close, i.close) * 50n > i.close) return { reason: 'close', stored: i.close, candle: last.close }
  const odd = bars.find((b) => differs(i.close!, b.close))
  return odd === undefined ? null : { reason: 'terms', stored: i.close, candle: odd.close }
}

/** The newest entry dated before `date`, or null. */
export function closeBefore(closes: readonly { date: ISODate; close: bigint }[], date: ISODate): PriorClose | null {
  let best: PriorClose | null = null
  for (const c of closes) if (c.date < date && (best === null || c.date > best.date)) best = { date: c.date, close: c.close }
  return best
}

const four = (v: bigint): string => `${v / 10_000n}.${String(v % 10_000n).padStart(4, '0')}`

function detailOf(drop: CandleDrop): string {
  switch (drop.reason) {
    case 'high': return `stored high ${four(drop.stored)}, regular candles' high ${four(drop.candle)}`
    case 'close': return `stored close ${four(drop.stored)}, last regular candle ${four(drop.candle)}`
    case 'terms': return `stored close ${four(drop.stored)}, a candle's close ${four(drop.candle)}`
    case 'before': return `previous close of ${drop.date} ${four(drop.stored)}, a candle's close ${four(drop.candle)}`
  }
}

const told = new Set<string>()

/** Writes the guard's line once per process, ticker, date and reason; the memory is emptied when it holds `DROP_LOG_LIMIT` keys. */
export function logCandleDrop(ticker: string, date: ISODate, drop: CandleDrop): void {
  const key = `${ticker}|${date}|${drop.reason}`
  if (told.has(key)) return
  if (told.size >= DROP_LOG_LIMIT) told.clear()
  told.add(key)
  console.log(`[ib-candles] dropped ${ticker} ${date} (${drop.reason}): ${detailOf(drop)}; judged without candles`)
}
