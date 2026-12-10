import { prevTradingDay } from '@st/calendar'
import { Hono } from 'hono'
import { ownerBarTickers, simBarTickers } from '../../domain/bar-tickers'
import { removeOn } from '../../domain/bar-use'
import { explanationOf } from '../../domain/split-decisions'
import { tickerList, withStoredRuns } from '../../pipeline/bar-ticker-list'
import { barState, barWhy } from '../../wire/price-bars-notice'
import type { HttpDeps } from '../app'

const LABEL = 'price-bars status'

const iso = (seconds: number | null): string | null => (seconds === null ? null : new Date(seconds * 1000).toISOString())

/**
 * What is stored of each collected ticker's candles. A ticker is `not-collected` when the job would not collect it now (no live
 * run, not on the owner's list: worked out at every request with the job's own list; while a run list cannot be read, the stored
 * `run` tickers count as collected), `terms-changed` when it is held (kept in the repository, so a restart does not lose it). The
 * newest run's outcome of each ticker is the one the repository stores (`lastOutcome`): it tells a ticker with no candle at all that
 * its fetches failed and gives `why` to a ticker that is behind, failing or has no candle (null only for a ticker no run has served
 * yet); `failing` is the repository's streak of failed runs. A held row also carries the figures the hold kept
 * (`hold`, null figures for a hold made before they were kept). `removeOn` is the day an idle ticker's candles are removed (null
 * until the owner was told). `POST /price-bars/:ticker/restart` is the owner's way out of a hold.
 */
export function priceBarsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/price-bars/status', async (c) => {
    const lastFinished = prevTradingDay(deps.today())
    const list = await tickerList(deps, () => ownerBarTickers(deps.repos.settingsRepo), () => simBarTickers(deps.repos.priceBarRepo, deps.today()), LABEL)
    const collected = new Set((await withStoredRuns(list, () => deps.repos.priceBarRepo.tickers.withSource('run'), LABEL)).map((x) => x.ticker))
    const rows = await deps.repos.priceBarRepo.status()
    const today = deps.today()
    const explained = await Promise.all(rows.map((row) => explanationOf(deps.repos, row, today)))
    return c.json({
      tickers: rows.map((row, i) => {
        const outcome = row.lastOutcome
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
    const row = (await deps.repos.priceBarRepo.status(ticker))[0]

    if (row !== undefined && (await explanationOf(deps.repos, row, deps.today())) !== null) return c.json({ error: 'explained' }, 409)
    const answer = await deps.repos.priceBarRepo.restart(ticker, deps.today())
    if (answer === 'not-found') return c.json({ error: 'not-found' }, 404)
    if (answer === 'not-held') return c.json({ error: 'not-held' }, 409)
    return c.json({ ok: true })
  })
  return r
}
