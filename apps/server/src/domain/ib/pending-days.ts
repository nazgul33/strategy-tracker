import { addDays } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibAssumeDay } from '@st/strategies/infinite-buying'
import { closeBefore } from './candle-check'
import { dayPrices, judgeDay } from './day-judgement'
import { storedDaysOf } from './day-plan'
import { closesFromOf, type IbLoadRepos } from './load'
import type { IbDayExpected } from './pending-labels'
import type { IbRunRow } from './repo-types'
import { closedOnOf } from './closed'
import { priceSplitsOf } from './splits'

export type IbDayRepos = Pick<IbLoadRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo' | 'priceHistoryRepo' | 'priceSplitRepo' | 'ibCorrectionRepo' | 'priceBarRepo'>

/**
 * What each of the given days expected, from the stored plan of that trade date, whatever cycle it was fixed in, the day's stored 30-minute
 * candles and the stored close and high of the run's ticker in that day's share basis: the day's orders are those of its parts, and `judgeDay`
 * judges their take-profit. A day with no plan, a cancelled day, a plan with no order and one with a part that cannot be read have no orders;
 * a day with orders and no stored close is not checked, and carries the judgement of its candles alone. The parts, the cancel marks and the
 * candles of all the days are read once each. It never throws on stored content.
 */
export async function loadDaysExpected(run: IbRunRow, dates: readonly ISODate[], repos: IbDayRepos): Promise<Map<ISODate, IbDayExpected>> {
  const days = [...new Set(dates)].sort()
  const out = new Map<ISODate, IbDayExpected>()
  if (days.length === 0) return out
  const [partRows, marks, splits, corrections, bars] = await Promise.all([
    repos.ibDayPlanRepo.forDates(run.id, days),
    repos.ibDayCancelRepo.listFrom(run.id, days[0]!),
    repos.priceSplitRepo.listForTicker(run.ticker),
    repos.ibCorrectionRepo.listForRun(run.id),
    repos.priceBarRepo.barsOn(run.ticker, days),
  ])
  // The closes are read from 20 days before `assume_from` (the first cycle's start, for a run created after migration 0023), where `loadIbParts`
  // reads them from, so the previous close of a day is the one `earlyDaysOf` finds. A run with a null `assume_from` reads all of them.
  const from = closesFromOf(run.assumeFrom ?? undefined)
  const tenBefore = addDays(days[0]!, -10)
  const stored = await repos.priceHistoryRepo.listForTicker(run.ticker, from !== undefined && from > tenBefore ? tenBefore : from)
  const closes = new Map(stored.map((r) => [r.tradeDate, r]))
  const plans = new Map(storedDaysOf(partRows, marks.map((m) => m.tradeDate)).map((d) => [d.tradeDate, d]))
  const priceSplits = priceSplitsOf(splits, corrections, closedOnOf(run))
  for (const date of days) {
    const { close, high } = dayPrices(date, closes.get(date), priceSplits)
    const day = plans.get(date)
    const { orders, judgement } = day === undefined
      ? { orders: null, judgement: null }
      : judgeDay({
        date, day, bars, stored: closes.get(date), priceSplits,
        ticker: run.ticker, before: closeBefore(stored.map((r) => ({ date: r.tradeDate, close: r.close })), date),
      })
    if (orders === null || orders.length === 0) out.set(date, { date, rows: null, checked: true, close, high })
    else if (close === null) out.set(date, { date, rows: null, checked: false, close, high, orders, judgement })
    else out.set(date, { date, rows: ibAssumeDay(orders, close, high, judgement), checked: true, close, high })
  }
  return out
}
