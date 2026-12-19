/**
 * The price model of the staging fake market: which tickers it knows, what a share is worth on a day, and the New York session
 * windows. Pure functions over a `MarketState` the control API edits; the Yahoo answers (staging-market-yahoo.ts) are built from it.
 */
import { dayInfo, isTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'

export const FAKE_BASES: Readonly<Record<string, number>> = { STGA: 5000, STGB: 4000, STGC: 6000, STGD: 3000, STGE: 7000, STGF: 4400, STGG: 3600 }
export const PROBE_RE = /^STGP[0-9A-Z]{6}$/
export const PROBE_BASE = 1000

export function isFakeTicker(ticker: string): boolean {
  const t = ticker.toUpperCase()
  return Object.hasOwn(FAKE_BASES, t) || PROBE_RE.test(t)
}

/** The base price of a fake ticker in cents. */
export function baseCents(ticker: string): number {
  const t = ticker.toUpperCase()
  if (Object.hasOwn(FAKE_BASES, t)) return FAKE_BASES[t]!
  if (PROBE_RE.test(t)) return PROBE_BASE
  throw new Error(`${ticker} is not a fake ticker`)
}

export interface FakeSplit { on: ISODate; numerator: number; denominator: number; reported: boolean }
export interface TickerState { quiet: ISODate[]; splits: FakeSplit[]; drift: number }
export interface Listing { ticker: string; on: ISODate; numerator: number; denominator: number }
export interface MarketState { tickers: Record<string, TickerState>; listed: Listing[] }

export const emptyState = (): MarketState => ({ tickers: {}, listed: [] })

/** The state of a ticker; a fresh one when it has none (not written into `state`). */
export function tickerState(state: MarketState, ticker: string): TickerState {
  return state.tickers[ticker.toUpperCase()] ?? { quiet: [], splits: [], drift: 1 }
}

const DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const OFFSET_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'longOffset' })

export function nyToday(now: Date): ISODate {
  const parts = DATE_FMT.formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** New York's offset from UTC in seconds at the instant `ms` (negative). */
function offsetSecondsAt(ms: number): number {
  const name = OFFSET_FMT.formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')!.value
  const m = /^GMT(?:([+-])(\d\d):(\d\d))?$/.exec(name)
  if (!m || !m[1]) return 0
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60)
}

/** Epoch seconds of New York wall time `hhmm` of `day`. */
export function nyEpoch(day: ISODate, hhmm: string): number {
  const wall = Date.parse(`${day}T${hhmm}:00Z`)
  const guess = wall - offsetSecondsAt(wall) * 1000
  return (wall - offsetSecondsAt(guess) * 1000) / 1000
}

/** New York's offset from UTC on `day` in seconds, as Yahoo's `gmtoffset` (-18000 in winter). */
export const nyGmtOffset = (day: ISODate): number => offsetSecondsAt(nyEpoch(day, '12:00') * 1000)

export type Session = 'pre' | 'regular' | 'post'
export interface SessionWindow { session: Session; start: number; end: number }

export function sessionWindows(day: ISODate): SessionWindow[] {
  const close = nyEpoch(day, dayInfo(day).earlyCloseET ?? '16:00')
  const open = nyEpoch(day, '09:30')
  return [
    { session: 'pre', start: nyEpoch(day, '04:00'), end: open },
    { session: 'regular', start: open, end: close },
    { session: 'post', start: close, end: close + 4 * 3600 },
  ]
}

/** The close of a day before any split or drift, in cents: even, within 10 cents of the base. */
export const baseCloseCents = (ticker: string, day: ISODate): number =>
  baseCents(ticker) + 2 * (((Number(day.replaceAll('-', '')) * 7) % 11) - 5)

/** What every price of `day` is multiplied by: the drift, and each split once it has happened or been reported. */
export function factorOn(ts: TickerState, day: ISODate): number {
  return ts.splits.reduce((f, s) => (s.reported || day >= s.on ? (f * s.denominator) / s.numerator : f), ts.drift)
}

/** The close of `day` in dollars. */
export const closeOn = (ticker: string, ts: TickerState, day: ISODate): number => (baseCloseCents(ticker, day) * factorOn(ts, day)) / 100

/** The pre-market price of `day` in dollars: the last close, on the basis of `day`. */
export const preMarketOn = (ticker: string, ts: TickerState, day: ISODate): number =>
  (baseCloseCents(ticker, prevTradingDay(day)) * factorOn(ts, day)) / 100

/** The last `count` trading days on or before `day`, ascending. */
export function tradingDaysUpTo(day: ISODate, count: number): ISODate[] {
  const days: ISODate[] = []
  let cur = isTradingDay(day) ? day : prevTradingDay(day)
  while (days.length < count) {
    days.push(cur)
    if (days.length < count) cur = prevTradingDay(cur)
  }
  return days.reverse()
}
