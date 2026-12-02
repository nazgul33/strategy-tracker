import { isTradingDay, nextTradingDay } from '@st/calendar'
import { DomainError, type ISODate } from '@st/core'
import type { IbStoredClose } from '../domain/ib/load'
import { cycleOn, simDay } from './ib-sim-day'
import { firstCycleRow, simRunRow } from './ib-sim-parts'
import { candleDays } from './ib-sim-prices'
import type { IbSimDayRecord, IbSimInput, IbSimPrices, IbSimResult, SimState } from './ib-sim-types'

/**
 * An Infinite Buying run computed day by day, from `from` through `to`, as if "Filled as assumed" were pressed every evening: each day is
 * the real run's own plan, sent row, assumption and settle, on the prices handed in. The last cycle is left open at `to`.
 * Throws DomainError('not-enough-bars') when no daily bar is dated from `from` through `to`.
 */
export function simulateIb(input: IbSimInput, prices: IbSimPrices): IbSimResult {
  const closes: IbStoredClose[] = prices.daily
    .filter((b) => b.date <= input.to)
    .map((b) => ({ date: b.date, close: b.close, high: b.high }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const barDates = new Set(closes.filter((c) => c.date >= input.from).map((c) => c.date))
  let firstDay = isTradingDay(input.from) ? input.from : nextTradingDay(input.from)
  while (firstDay <= input.to && !barDates.has(firstDay)) firstDay = nextTradingDay(firstDay)
  if (firstDay > input.to) throw new DomainError('not-enough-bars')

  const s: SimState = {
    run: simRunRow(input, firstDay), cycles: [firstCycleRow(input, firstDay)], fills: [], closes, candles: candleDays(prices.candles),
    nextFillId: 1, nextSentId: 1,
  }
  const days: IbSimDayRecord[] = []
  let stop: IbSimResult['stop'] = null
  for (let d: ISODate = firstDay; d <= input.to; d = nextTradingDay(d)) {
    const at = cycleOn(s, d)
    if (at === 'no-funds') {
      stop = { reason: 'no-funds', on: d }
      break
    }
    days.push(simDay(s, d, at))
  }
  return { firstDay, lastDay: days.at(-1)?.date ?? firstDay, days, cycles: s.cycles, fills: s.fills, stop }
}
