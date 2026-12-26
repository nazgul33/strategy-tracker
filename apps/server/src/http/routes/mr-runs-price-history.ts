import { Hono } from 'hono'
import { isIsoDate } from '@st/core'
import type { OHLCBar } from '@st/market-data'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { closesInRunTerms } from '../mr-price-history-terms'
import { prevTradingDay, type ISODate } from '@st/calendar'

// one ranged read through the injected (cached) bar reader over
// [start, prevTradingDay(today)]; the reader fetches only what it has never
// fetched before. The cached reader also persists the full OHLC rows, so the
// route only reads closes from the result and never writes them itself.
async function backfillPriceHistory(
  deps: HttpDeps,
  ticker: string,
  start: string,
  today: ISODate,
): Promise<{ tradeDate: ISODate; close: bigint }[]> {
  if (!deps.fetchDailyBars) return []
  const to = prevTradingDay(today)
  let bars: OHLCBar[]
  try {
    bars = await deps.fetchDailyBars(ticker, start, to)
  } catch (e) {
    console.error('daily bars fetch failed:', ticker, String(e))
    return []
  }
  const byDate = new Map<string, bigint>()
  for (const b of bars) {
    const tradeDate: string = b.date
    if (tradeDate >= start && tradeDate <= to && !byDate.has(tradeDate)) byDate.set(tradeDate, b.close)
  }
  return [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([tradeDate, close]) => ({ tradeDate, close }))
}

export function mrRunsPriceHistoryRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  // daily closes for the run's ticker, for the price-history chart.
  // The pipeline only collects from the first morning run on, so the caller
  // can ask to backfill a start date (the day before the first buy); collected
  // days are served from the DB and never refetched — settled closes are final.
  // Persistence belongs to the cached bar reader; this route does not write.
  // `to` caps the answer (the chart sends the previous trading day, so a close the
  // evening job stored for today is left out); the closes are read in the run's
  // terms, through its split answers.
  r.get('/runs/:id/price-history', async (c) => {
    const id = parseId(c.req.param('id'))
    const run = id === null ? null : await deps.repos.runRepo.get(id)
    if (!run) return c.json({ error: 'not found' }, 404)

    const wantRaw = c.req.query('start')
    // a start that is not a calendar date is ignored
    const want = isIsoDate(wantRaw) ? wantRaw : undefined
    // an optional inclusive upper bound; the chart sends the previous trading day
    const upTo = c.req.query('to')
    if (upTo !== undefined && !isIsoDate(upTo)) return c.json({ error: 'invalid to' }, 400)
    const rows: { tradeDate: string; close: bigint }[] = await deps.repos.priceHistoryRepo.listForTicker(run.ticker)
    let start = rows.length > 0 ? rows[0].tradeDate : null

    const today = deps.today()
    const needBackfill =
      want !== undefined && want < today && (start === null || want < start)
    if (needBackfill) {
      // backfill only ever fills gaps before the collected range (or seeds it)
      const fetched = await backfillPriceHistory(deps, run.ticker, want, today)
      if (fetched.length > 0) {
        const have = new Map(rows.map((r) => [r.tradeDate, r.close]))
        for (const b of fetched) have.set(b.tradeDate, b.close)
        rows.length = 0
        for (const [tradeDate, close] of [...have].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
          rows.push({ tradeDate, close })
        }
        start = rows[0].tradeDate
      }
    }

    let out = rows
    if (start !== null && want !== undefined) out = rows.filter((r) => r.tradeDate >= want)
    if (upTo !== undefined) out = out.filter((r) => r.tradeDate <= upTo)
    return c.json(jsonBig({ start, bars: await closesInRunTerms(deps.repos, run, out, today) }))
  })

  return r
}
