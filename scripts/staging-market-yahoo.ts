/**
 * The Yahoo chart answers of the staging fake market: the four query forms the app sends, built from the price model
 * (staging-market-model.ts) in the shapes the real parsers of packages/market-data read.
 */
import { addDays, isTradingDay, type ISODate } from '../packages/calendar/src/index'
import {
  closeOn, nyEpoch, nyGmtOffset, nyToday, preMarketOn, sessionWindows, tickerState, tradingDaysUpTo, type MarketState, type TickerState,
} from './staging-market-model'

export interface Answer { status: number; body: unknown }

const BAD_REQUEST: Answer = { status: 400, body: { chart: { result: null, error: { code: 'Bad Request', description: 'not served by the staging market' } } } }
const CANDLE_SECONDS: Record<string, number> = { '30m': 1800, '1h': 3600 }
const CANDLE_DAYS: Record<string, number> = { '5d': 5, '60d': 60, '730d': 730 }

interface Quote { open: number[]; high: number[]; low: number[]; close: number[]; volume: number[] }
const quote = (): Quote => ({ open: [], high: [], low: [], close: [], volume: [] })

/** The reported splits inside the first and last of `days`, keyed the way Yahoo does. */
function eventsOf(ts: TickerState, days: ISODate[]): { events?: unknown } {
  if (days.length === 0) return {}
  const inside = ts.splits.filter((s) => s.reported && days[0]! <= s.on && s.on <= days.at(-1)!)
  if (inside.length === 0) return {}
  const splits = Object.fromEntries(inside.map((s) => {
    const date = nyEpoch(s.on, '09:30')
    return [String(date), { date, numerator: s.numerator, denominator: s.denominator, splitRatio: `${s.numerator}:${s.denominator}` }]
  }))
  return { events: { splits } }
}

function ok(symbol: string, timestamp: number[], q: Quote, extra: { meta?: object; events?: unknown } = {}): Answer {
  const { meta, ...rest } = extra
  return { status: 200, body: { chart: { result: [{ meta: { symbol, ...meta }, timestamp, indicators: { quote: [q] }, ...rest }], error: null } } }
}

/** A daily answer over `days`: a day has a bar before today, and today has one once the market is open. */
function dailyAnswer(ticker: string, ts: TickerState, days: ISODate[], today: ISODate, now: Date): Answer {
  const opened = now.getTime() / 1000 >= nyEpoch(today, '09:30')
  const q = quote()
  const stamps: number[] = []
  for (const day of days.filter((d) => d < today || (d === today && opened))) {
    const open = preMarketOn(ticker, ts, day)
    const close = closeOn(ticker, ts, day)
    stamps.push(nyEpoch(day, '09:30'))
    q.open.push(open); q.high.push(Math.max(open, close)); q.low.push(Math.min(open, close)); q.close.push(close); q.volume.push(1_000_000)
  }
  return ok(ticker, stamps, q, eventsOf(ts, days))
}

function candleAnswer(ticker: string, ts: TickerState, days: ISODate[], size: number, today: ISODate, now: Date): Answer {
  const nowSec = Math.floor(now.getTime() / 1000)
  const q = quote()
  const stamps: number[] = []
  const periods: Record<string, unknown[]> = { pre: [], regular: [], post: [] }
  for (const day of days) {
    const quiet = ts.quiet.includes(day)
    const offset = nyGmtOffset(day)
    for (const w of sessionWindows(day)) {
      periods[w.session]!.push([{ timezone: offset === -14_400 ? 'EDT' : 'EST', start: w.start, end: w.end, gmtoffset: offset }])
      if (w.session === 'pre' && quiet) continue
      const price = w.session === 'pre' ? preMarketOn(ticker, ts, day) : closeOn(ticker, ts, day)
      for (let start = w.start; start < w.end; start += size) {
        if (day === today && start > nowSec) break
        stamps.push(start)
        q.open.push(price); q.high.push(price); q.low.push(price); q.close.push(price); q.volume.push(1000)
      }
    }
  }
  return ok(ticker, stamps, q, { meta: { tradingPeriods: periods }, ...eventsOf(ts, days) })
}

function minuteAnswer(ticker: string, ts: TickerState, today: ISODate, now: Date): Answer {
  const nowSec = Math.floor(now.getTime() / 1000)
  const q = quote()
  const stamps: number[] = []
  if (isTradingDay(today) && !ts.quiet.includes(today) && nowSec >= nyEpoch(today, '04:00')) {
    const price = preMarketOn(ticker, ts, today)
    for (let start = nyEpoch(today, '04:00'); start < nyEpoch(today, '09:30') && start <= nowSec; start += 60) {
      stamps.push(start)
      q.open.push(price); q.high.push(price); q.low.push(price); q.close.push(price); q.volume.push(1000)
    }
  }
  return ok(ticker, stamps, q)
}

/** The trading days from `from` to `to` that are not after `today`. */
function tradingDaysBetween(from: ISODate, to: ISODate, today: ISODate): ISODate[] {
  const days: ISODate[] = []
  for (let d = from; d <= to && d <= today; d = addDays(d, 1)) if (isTradingDay(d)) days.push(d)
  return days
}

const utcDate = (seconds: number): ISODate => new Date(seconds * 1000).toISOString().slice(0, 10)

export function chartAnswer(ticker: string, url: URL, state: MarketState, now: Date): Answer {
  const today = nyToday(now)
  const ts = tickerState(state, ticker)
  const p = url.searchParams
  const interval = p.get('interval')
  const range = p.get('range') ?? ''
  const period1 = Number(p.get('period1'))
  const period2 = Number(p.get('period2'))
  if (interval === '1d' && p.has('period1') && p.has('period2') && Number.isFinite(period1) && Number.isFinite(period2)) {
    return dailyAnswer(ticker, ts, tradingDaysBetween(utcDate(period1), utcDate(period2 - 86_400), today), today, now)
  }
  if (interval === '1d' && range === '10d') return dailyAnswer(ticker, ts, tradingDaysUpTo(today, 10), today, now)
  if (interval === '1m' && range === '1d') return minuteAnswer(ticker, ts, today, now)
  if (interval !== null && Object.hasOwn(CANDLE_SECONDS, interval) && Object.hasOwn(CANDLE_DAYS, range)) {
    return candleAnswer(ticker, ts, tradingDaysUpTo(today, CANDLE_DAYS[range]!), CANDLE_SECONDS[interval]!, today, now)
  }
  return BAD_REQUEST
}
