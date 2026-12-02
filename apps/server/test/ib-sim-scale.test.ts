import { expect, test } from 'bun:test'
import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import type { OHLCBar } from '@st/market-data'
import type { SimBar } from '../src/domain/repo-types'
import { simulateIb } from '../src/sim/ib-sim'
import { bar, c1h, c30, COST_PPM, lead, simSettings } from './ib-sim-fixture'

const FROM: ISODate = '2025-01-02'
const TO: ISODate = '2026-12-01'
const FALL_PPM = -2_000
const CANDLE_DAYS = 60

test('about 480 trading days of a price that falls 0.2% a day, 30-minute candles on the last 60 and 1-hour candles on the others, run in under a minute', () => {
  const dates: ISODate[] = [FROM]
  while (dates.at(-1)! < TO) dates.push(nextTradingDay(dates.at(-1)!))
  const daily: OHLCBar[] = lead(FROM, 100_000n)
  const candles: SimBar[] = []
  let close = 100_000n
  dates.forEach((d, i) => {
    const prev = close
    close = roundDiv(close * BigInt(1_000_000 + FALL_PPM), 1_000_000n * 100n) * 100n
    daily.push(bar(d, close))
    if (i >= dates.length - CANDLE_DAYS) {
      candles.push(
        c30(d, '04:00', 'pre', { high: prev, close: prev }),
        c30(d, '09:30', 'regular', { open: prev, high: prev, close }),
        c30(d, '15:30', 'regular', { open: prev, high: prev, close }),
      )
    } else {
      candles.push(
        c1h(d, '04:00', 'pre', { open: prev, high: prev, close: prev }),
        c1h(d, '09:30', 'regular', { open: prev, high: prev, close }),
      )
    }
  })

  const started = performance.now()
  const r = simulateIb({ ticker: 'SIMQ', from: FROM, to: TO, settings: simSettings({ poolCents: 100_000_000 }), costPpm: COST_PPM }, { daily, candles })
  const ms = Math.round(performance.now() - started)
  console.log(`[ib-sim] ${r.days.length} days in ${ms} ms`)

  expect(r.stop).toBeNull()
  expect(r.cycles).toHaveLength(1)
  expect(r.days).toHaveLength(dates.length)
  expect(r.firstDay).toBe(FROM)
  expect(r.lastDay).toBe(TO)
  expect(ms).toBeLessThan(60_000)
}, 120_000)
