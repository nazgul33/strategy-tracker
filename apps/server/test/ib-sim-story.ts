import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import type { OHLCBar } from '@st/market-data'
import type { IbSettings } from '@st/strategies/infinite-buying'
import type { SimBar } from '../src/domain/repo-types'
import { bar, c30, COST_PPM, lead, simSettings } from './ib-sim-fixture'

export interface SimStory { ticker: string; settings: IbSettings; costPpm: number; firstDay: ISODate; lastDay: ISODate; daily: OHLCBar[]; candles: SimBar[] }

const FIRST_DAY: ISODate = '2027-01-04'
const LEAD_CLOSE = 100_000n
const SEGMENTS: [days: number, ppm: number][] = [
  [30, -15_000], [18, 20_000],
  [20, -8_000],
  [52, -5_000],
]
/** The day (0-based) with no candle at all, and the days whose one extra candle reaches twice the previous close: [day, hh:mm, session]. */
const NO_CANDLE_DAY = 3
const SPIKES: Record<number, [string, 'pre' | 'regular' | 'post']> = { 52: ['08:00', 'pre'], 56: ['11:00', 'regular'], 60: ['17:00', 'post'] }

const cents = (price: bigint, ppm: number): bigint => roundDiv(price * BigInt(1_000_000 + ppm), 1_000_000n * 100n) * 100n

/**
 * One price story for a real run and the sim: `SIMQ` for about 120 trading days from 2027-01-04, a daily bar every day. Every day has a 04:00
 * pre-market candle (the day's reference, within 0.1% of the last close) and regular candles whose highs stay at the reference, below any
 * take-profit; the daily high is the close, except on the regular spike day (twice the previous close). A fall, then a rise that sells the first cycle out by the daily high, then spike days.
 */
export function simStory(o: { compounding: boolean; reverseAboveTenths?: number; reverseOnPrice?: boolean }): SimStory {
  const closes: bigint[] = []
  for (const [n, ppm] of SEGMENTS) for (let i = 0; i < n; i++) closes.push(cents(closes.at(-1) ?? LEAD_CLOSE, ppm))
  const dates: ISODate[] = [FIRST_DAY]
  while (dates.length < closes.length) dates.push(nextTradingDay(dates.at(-1)!))

  const daily: OHLCBar[] = lead(FIRST_DAY, LEAD_CLOSE)
  const candles: SimBar[] = []
  dates.forEach((d, i) => {
    const c = closes[i]!
    const p = i === 0 ? LEAD_CLOSE : closes[i - 1]!
    const spike = SPIKES[i]
    daily.push(spike?.[1] === 'regular' ? bar(d, c, p * 2n) : bar(d, c))
    if (i === NO_CANDLE_DAY) return
    const r = cents(p, i % 2 === 0 ? 1_000 : -1_000)
    candles.push(
      c30(d, '04:00', 'pre', { high: r, close: r }),
      c30(d, '09:30', 'regular', { open: r, high: r, close: cents(p, (i % 2 === 0 ? 1_000 : -1_000) / 2) }),
      c30(d, '12:00', 'regular', { open: r, high: r, close: c }),
      c30(d, '15:30', 'regular', { open: r, high: r, close: c }),
    )
    if (spike) candles.push(c30(d, spike[0], spike[1], { open: r, high: p * 2n, close: r }))
  })
  return {
    ticker: 'SIMQ',
    settings: simSettings({
      compounding: o.compounding,
      ...(o.reverseAboveTenths === undefined ? {} : { reverseAboveTenths: o.reverseAboveTenths }),
      ...(o.reverseOnPrice === undefined ? {} : { reverseOnPrice: o.reverseOnPrice }),
    }),
    costPpm: COST_PPM, firstDay: FIRST_DAY, lastDay: dates.at(-1)!, daily,
    candles: candles.sort((a, b) => a.startAt - b.startAt),
  }
}
