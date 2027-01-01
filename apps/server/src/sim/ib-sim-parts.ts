import { addDays, nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { INFINITE_BUYING } from '@st/strategies/infinite-buying'
import type { IbStoredDay } from '../domain/ib/day-plan'
import type { IbParts } from '../domain/ib/load'
import type { IbCycleRow, IbRunRow } from '../domain/ib/repo-types'
import type { DayBar } from '../domain/repo-types'
import type { IbSimInput, SimState } from './ib-sim-types'

const CLOSES_LEAD_DAYS = 20

export function simRunRow(input: IbSimInput, firstDay: ISODate): IbRunRow {
  return {
    id: 0, strategyKey: INFINITE_BUYING, ticker: input.ticker, name: 'sim', costPpm: input.costPpm, status: 'active', pauseCause: null, createdAt: '',
    ...input.settings, holdReason: null, assumeFrom: firstDay, closedOn: null,
  }
}

export function firstCycleRow(input: IbSimInput, firstDay: ISODate): IbCycleRow {
  const { settings } = input
  return {
    id: 1, runId: 0, seq: 1, startDate: firstDay, poolCents: settings.poolCents, surplusCents: 0, splits: settings.splits,
    volatilityPpm: settings.volatilityPpm, costPpm: input.costPpm, openFillId: 0,
    reverseAboveTenths: settings.reverseAboveTenths ?? null, ...(settings.reverseOnPrice ? { reverseOnPrice: true } : {}), createdAt: '',
  }
}

/**
 * What `loadIbParts` would load for the run as of day `d`. `before`: the morning of `d`, before its close is known (`d` is the order day);
 * `on`: the evening of `d`, its close stored and the next trading day the order day. Nothing is settled, held or corrected, and no split is recorded.
 */
export function partsOf(
  s: SimState, cycle: IbCycleRow, o: { through: 'before' | 'on'; d: ISODate; plans: IbStoredDay[]; bars: DayBar[] },
): IbParts {
  const from = addDays(s.cycles[0]!.startDate, -CLOSES_LEAD_DAYS)
  const closes = s.closes.filter((c) => c.date >= from && (o.through === 'before' ? c.date < o.d : c.date <= o.d))
  return {
    run: s.run, cycles: s.cycles, fills: s.fills, corrections: [], holds: [], closes, priceSplits: [], plans: o.plans, cancelled: [], settled: [],
    assumeBefore: o.through === 'before' ? o.d : nextTradingDay(o.d), bars: o.bars,
  }
}
