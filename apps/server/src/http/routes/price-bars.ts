import { prevTradingDay } from '@st/calendar'
import { Hono } from 'hono'
import { ownerBarTickers, simBarTickers } from '../../domain/bar-tickers'
import { removeOn } from '../../domain/bar-use'
import { explanationOf } from '../../domain/split-decisions'
import { lastPriceBarsResult, tickerList } from '../../pipeline/price-bars'
import { barState, barWhy } from '../../wire/price-bars-notice'
import type { HttpDeps } from '../app'

type LastResult = typeof lastPriceBarsResult

const iso = (seconds: number | null): string | null => (seconds === null ? null : new Date(seconds * 1000).toISOString())

/**
 * What is stored of each collected ticker's candles. A ticker is `not-collected` when the job would not collect it now (no live
 * run, not on the owner's list: worked out at every request with the job's own list), `terms-changed` when it is held (kept in
 * the repository, so a restart does not lose it). `last` is where the newest run's outcomes come from, which only tell a ticker
 * with no candle at all that its fetches failed and gives `why` to a ticker that is behind or has no candle (null after a
 * restart, until a run has served the ticker); tests give their own. A held row also carries the figures the hold kept
 * (`hold`, null figures for a hold made before they were kept). `removeOn` is the day an idle ticker's candles are removed (null
 * until the owner was told). `POST /price-bars/:ticker/restart` is the owner's way out of a hold.
 */
export function priceBarsRouter(deps: HttpDeps, last: LastResult = lastPriceBarsResult): Hono {
  const r = new Hono()
  r.get('/price-bars/status', async (c) => {
    const lastFinished = prevTradingDay(deps.today())
    const outcomes = last()?.result.outcomes ?? {}
    const collected = new Set(
      (await tickerList(deps, () => ownerBarTickers(deps.repos.settingsRepo), () => simBarTickers(deps.repos.priceBarRepo, deps.today()))).map((x) => x.ticker),
    )
    const rows = await deps.repos.priceBarRepo.status()
    const today = deps.today()
    const explained = await Promise.all(rows.map((row) => explanationOf(deps.repos, row, today)))
    return c.json({
      tickers: rows.map((row, i) => {
        const outcome = outcomes[row.ticker]
        const state = barState(row, lastFinished, outcome, collected.has(row.ticker))
        return {
          ticker: row.ticker,
          source: row.source,
          count30m: row.count30m,
          count1h: row.count1h,
          oldest30m: iso(row.oldest30m),
          newest30m: iso(row.newest30m),
          state,
          why: barWhy(state, outcome),
          explanation: explained[i]?.kind ?? null,
          hold: row.hold === null ? null : {
            since: new Date(row.hold.at).toISOString(),
            compared: row.hold.compared,
            differed: row.hold.differed,
            factorPpm: row.hold.factorPpm,
          },
          removeOn: removeOn(row),
        }
      }),
    })
  })
  r.post('/price-bars/:ticker/restart', async (c) => {
    const ticker = c.req.param('ticker').trim().toUpperCase()
    // a held ticker whose hold something explains waits: nothing is deleted
    const row = (await deps.repos.priceBarRepo.status()).find((x) => x.ticker === ticker)

    if (row !== undefined && (await explanationOf(deps.repos, row, deps.today())) !== null) return c.json({ error: 'explained' }, 409)
    const answer = await deps.repos.priceBarRepo.restart(ticker, deps.today())
    if (answer === 'not-found') return c.json({ error: 'not-found' }, 404)
    if (answer === 'not-held') return c.json({ error: 'not-held' }, 409)
    return c.json({ ok: true })
  })
  return r
}
