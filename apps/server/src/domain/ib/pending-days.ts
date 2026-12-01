import type { ISODate } from '@st/core'
import { ibAssumeDay } from '@st/strategies/infinite-buying'
import { dayPrices } from './assumed'
import type { IbLoadRepos } from './load'
import type { IbDayExpected } from './pending-labels'
import type { IbRunRow } from './repo-types'
import { ordersOf, SENT_KINDS } from './sent-orders'
import { priceSplitsOf } from './splits'

export type IbDayRepos = Pick<IbLoadRepos, 'ibDayLogRepo' | 'priceHistoryRepo' | 'priceSplitRepo' | 'ibCorrectionRepo'>

/**
 * What each of the given days expected, from the newest sent row (morning or resend) of that trade date, whatever cycle it was sent in, and
 * the stored close and high of the run's ticker in that day's share basis. A day with no sent row, no order in it, or a row that cannot be
 * read has no orders; a day with orders and no stored close is not checked, and carries the orders that were sent. It never throws on stored content.
 */
export async function loadDaysExpected(run: IbRunRow, dates: readonly ISODate[], repos: IbDayRepos): Promise<Map<ISODate, IbDayExpected>> {
  const days = [...new Set(dates)].sort()
  const out = new Map<ISODate, IbDayExpected>()
  if (days.length === 0) return out
  const [sent, stored, splits, corrections] = await Promise.all([
    repos.ibDayLogRepo.ordersForDates(run.id, days, SENT_KINDS),
    repos.priceHistoryRepo.listForTicker(run.ticker, days[0]),
    repos.priceSplitRepo.listForTicker(run.ticker),
    repos.ibCorrectionRepo.listForRun(run.id),
  ])
  const closes = new Map(stored.map((r) => [r.tradeDate, r]))
  const logs = new Map(sent.map((r) => [r.tradeDate, r]))
  const priceSplits = priceSplitsOf(splits, corrections)
  for (const date of days) {
    const { close, high } = dayPrices(date, closes.get(date), priceSplits)
    const log = logs.get(date)
    const orders = log === undefined ? null : ordersOf(log.ordersJson)
    if (orders === null || orders.length === 0) out.set(date, { date, rows: null, checked: true, close, high })
    else if (close === null) out.set(date, { date, rows: null, checked: false, close, high, orders })
    else out.set(date, { date, rows: ibAssumeDay(orders, close, high), checked: true, close, high })
  }
  return out
}
