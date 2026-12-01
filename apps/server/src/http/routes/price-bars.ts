import { prevTradingDay } from '@st/calendar'
import { Hono } from 'hono'
import { ownerBarTickers } from '../../domain/bar-tickers'
import { lastPriceBarsResult, tickerList } from '../../pipeline/price-bars'
import { barState } from '../../wire/price-bars-notice'
import type { HttpDeps } from '../app'

type LastResult = typeof lastPriceBarsResult

const iso = (seconds: number | null): string | null => (seconds === null ? null : new Date(seconds * 1000).toISOString())

/**
 * What is stored of each collected ticker's candles. A ticker is `not-collected` when the job would not collect it now (no live
 * run, not on the owner's list: worked out at every request with the job's own list), `terms-changed` when it is held (kept in
 * the repository, so a restart does not lose it). `last` is where the newest run's outcomes come from, which only tell a ticker
 * with no candle at all that its fetches failed; tests give their own.
 */
export function priceBarsRouter(deps: HttpDeps, last: LastResult = lastPriceBarsResult): Hono {
  const r = new Hono()
  r.get('/price-bars/status', async (c) => {
    const lastFinished = prevTradingDay(deps.today())
    const outcomes = last()?.result.outcomes ?? {}
    const collected = new Set((await tickerList(deps, () => ownerBarTickers(deps.repos.settingsRepo))).map((x) => x.ticker))
    const rows = await deps.repos.priceBarRepo.status()
    return c.json({
      tickers: rows.map((row) => ({
        ticker: row.ticker,
        source: row.source,
        count30m: row.count30m,
        count1h: row.count1h,
        oldest30m: iso(row.oldest30m),
        newest30m: iso(row.newest30m),
        state: barState(row, lastFinished, outcomes[row.ticker], collected.has(row.ticker)),
      })),
    })
  })
  return r
}
