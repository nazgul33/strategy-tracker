import { prevTradingDay } from '@st/calendar'
import { Hono } from 'hono'
import { barReady, oneBarTicker } from '../../domain/bar-ready'
import { ibMorningIdle } from '../../pipeline/ib-day'
import type { HttpDeps } from '../app'

/**
 * What a simulation needs of a ticker's candles, and the one request that fetches a size of them. `GET /price-bars/:ticker/ready`
 * answers `barReady`; `POST /price-bars/:ticker/collect { size }` makes the ticker's row when it has none (source `sim`, an
 * existing row keeps its source), waits for a running pass of the 04:30 job, asks the collector once (`60d` for 30-minute candles,
 * `730d` for 1-hour ones), writes the backfill mark and answers the count of that size; when the row was removed meanwhile it makes
 * the row again, writes no mark and answers 502 `try-again`. A 30-minute collect that leaves the ticker with no 30-minute candle
 * at all answers 404 `no-candles`, writes no mark and removes the row when this call made it; a 1-hour collect that stores nothing
 * is marked and answers count 0. It never throws.
 */
export function priceBarsCollectRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const bars = () => deps.repos.priceBarRepo

  r.get('/price-bars/:ticker/ready', async (c) => {
    const ticker = oneBarTicker(c.req.param('ticker'))
    if (ticker === null) return c.json({ error: 'invalid-ticker' }, 400)
    const today = deps.today()
    const row = (await bars().status()).find((x) => x.ticker === ticker)
    return c.json(barReady(row, prevTradingDay(today), today))
  })

  r.post('/price-bars/:ticker/collect', async (c) => {
    const collectBars = deps.collectBars
    if (collectBars === undefined) return c.json({ error: 'off' }, 503)
    const ticker = oneBarTicker(c.req.param('ticker'))
    if (ticker === null) return c.json({ error: 'invalid-ticker' }, 400)
    const body: unknown = await c.req.json().catch(() => null)
    const size = typeof body === 'object' && body !== null ? (body as { size?: unknown }).size : undefined
    if (size !== '30m' && size !== '1h') return c.json({ error: 'invalid-body' }, 400)
    try {
      const today = deps.today()
      const row = (await bars().status()).find((x) => x.ticker === ticker)
      if (size === '1h' && row?.backfilled30m !== true) return c.json({ error: 'bars-30m-first' }, 409)
      const made = (await bars().tickers.useForSim(ticker, today)) === 'made'
      await (deps.morningIdle ?? ibMorningIdle)()
      const outcome = await collectBars(ticker, size, size === '30m' ? '60d' : '730d')
      if (outcome === 'stored') {
        // The row was removed while the candles were fetched (the daily check), so they may be gone with it. Make the row again, so
        // that no candle is left without one, but do not mark: a mark would say "ready" for candles that are not there. The next
        // collect fetches again and marks.
        const stored = (await bars().status()).find((x) => x.ticker === ticker)
        if (stored === undefined) {
          await bars().tickers.useForSim(ticker, today)
          return c.json({ error: 'try-again' }, 502)
        }
        if (size === '30m' && stored.count30m === 0) {
          if (made) await bars().tickers.dropIfEmpty(ticker)
          return c.json({ error: 'no-candles' }, 404)
        }
        if (!(await bars().tickers.markBackfilled(ticker, size))) {
          await bars().tickers.useForSim(ticker, today)
          return c.json({ error: 'try-again' }, 502)
        }
        const after = (await bars().status()).find((x) => x.ticker === ticker)
        return c.json({ ok: true, count: (size === '30m' ? after?.count30m : after?.count1h) ?? 0 })
      }
      if (outcome === 'terms-changed') return c.json({ error: 'ticker-held' }, 409)
      if (outcome === 'no-data') {
        if (made) await bars().tickers.dropIfEmpty(ticker)
        return c.json({ error: 'unknown-symbol' }, 404)
      }
      return c.json({ error: 'try-again' }, 502)
    } catch (e) {
      console.error(`[price-bars] collecting ${ticker} ${size} for a simulation failed:`, String(e))
      return c.json({ error: 'try-again' }, 502)
    }
  })
  return r
}
