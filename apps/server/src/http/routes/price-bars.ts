import { prevTradingDay } from '@st/calendar'
import { Hono } from 'hono'
import { lastPriceBarsResult } from '../../pipeline/price-bars'
import { barState } from '../../wire/price-bars-notice'
import type { HttpDeps } from '../app'

type LastResult = typeof lastPriceBarsResult

const iso = (seconds: number | null): string | null => (seconds === null ? null : new Date(seconds * 1000).toISOString())

/** What is stored of each collected ticker's candles. `last` is where the newest run's outcomes come from; tests give their own. */
export function priceBarsRouter(deps: HttpDeps, last: LastResult = lastPriceBarsResult): Hono {
  const r = new Hono()
  r.get('/price-bars/status', async (c) => {
    const lastFinished = prevTradingDay(deps.today())
    const outcomes = last()?.result.outcomes ?? {}
    const rows = await deps.repos.priceBarRepo.status()
    return c.json({
      tickers: rows.map((row) => ({
        ticker: row.ticker,
        source: row.source,
        count30m: row.count30m,
        count1h: row.count1h,
        oldest30m: iso(row.oldest30m),
        newest30m: iso(row.newest30m),
        state: barState(row, lastFinished, outcomes[row.ticker]),
      })),
    })
  })
  return r
}
