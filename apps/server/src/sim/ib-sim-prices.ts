import type { ISODate } from '@st/core'
import { candleClose } from '../domain/ib/reference-price'
import type { DayBar, SimBar } from '../domain/repo-types'
import { etTime } from '../wire/deps'

export type SimCandleSize = '30m' | '1h' | 'none'
export interface SimDayCandles { size: SimCandleSize; bars: SimBar[] }

export const NO_CANDLES: SimDayCandles = { size: 'none', bars: [] }

/** Per trade date: the day's 30-minute candles when it has any, else its 1-hour candles. Bars come back ascending by start. */
export function candleDays(candles: readonly SimBar[]): Map<ISODate, SimDayCandles> {
  const bySize = new Map<ISODate, { '30m': SimBar[]; '1h': SimBar[] }>()
  for (const bar of candles) {
    const day = bySize.get(bar.tradeDate) ?? { '30m': [], '1h': [] }
    day[bar.size].push(bar)
    bySize.set(bar.tradeDate, day)
  }
  const days = new Map<ISODate, SimDayCandles>()
  for (const [date, day] of bySize) {
    const size = day['30m'].length > 0 ? '30m' : '1h'
    days.set(date, { size, bars: day[size].sort((a, b) => a.startAt - b.startAt) })
  }
  return days
}

/** 30m: the close of the day's 04:00 pre-market candle; 1h: its open. Null when there is none or the price is not above 0. */
export function simReferencePrice(date: ISODate, day: SimDayCandles): bigint | null {
  if (day.size === '30m') return candleClose(day.bars, date)
  if (day.size === 'none') return null
  const bar = day.bars.find((b) => b.tradeDate === date && b.session === 'pre' && etTime(new Date(b.startAt * 1000)) === '04:00')
  return bar && bar.open > 0n ? bar.open : null
}

/** Epoch seconds of `hhmm` New York time on `date`: UTC is four hours ahead in summer time and five in winter time; the one that reads `hhmm` is it. */
export function nyInstant(date: ISODate, hhmm: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const [h, min] = hhmm.split(':').map(Number) as [number, number]
  for (const offset of [4, 5]) {
    const at = Date.UTC(y, m - 1, d, h + offset, min)
    if (etTime(new Date(at)) === hhmm) return at / 1000
  }
  throw new Error(`no ${hhmm} New York on ${date}`)
}

/** When the day's orders exist: 04:00 New York for a 1-hour day, 04:30 otherwise. */
export function sentMoment(date: ISODate, size: SimCandleSize): number {
  return nyInstant(date, size === '1h' ? '04:00' : '04:30')
}

export function dayBarsOf(bars: readonly SimBar[]): DayBar[] {
  return bars.map((b) => ({ startAt: b.startAt, tradeDate: b.tradeDate, session: b.session, high: b.high, close: b.close }))
}
