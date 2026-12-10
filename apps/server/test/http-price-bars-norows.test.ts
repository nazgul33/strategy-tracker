import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { collectBars } from '../src/market/price-bars'
import { priceBarsRouter } from '../src/http/routes/price-bars'
import { makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'
import { setup } from './price-bars-collect-fixture'

// A symbol the provider knows that has no candle in the range answers 200 with a result and no rows: the real collector stores
// nothing and says `stored`, and the status route words it as "nothing new" (behind) or "nothing usable" (no candle), never as an unknown symbol.
describe('GET /api/price-bars/status, a provider answer with no rows', () => {
  test('a ticker with old candles reads behind / nothing-new, one with none no-candles / nothing-new', async () => {
    const t = setup() // today 2026-12-16 for the collector
    await t.f.priceBarRepo.tickers.ensure('OLD', 'owner')
    await t.f.priceBarRepo.tickers.markBackfilled('OLD', '30m')
    t.f.rows.push({ ...candle('2026-11-04', 0), ticker: 'OLD', barSize: '30m' })
    await t.f.priceBarRepo.tickers.ensure('NONE', 'owner')
    t.intraday.bars = []
    const outcomes = { OLD: await collectBars('OLD', '30m', '5d', t.deps), NONE: await collectBars('NONE', '30m', '5d', t.deps) }
    expect(outcomes).toEqual({ OLD: 'stored', NONE: 'stored' })
    expect(t.f.rows).toHaveLength(1)

    const f = makeFakes()
    f.settings.barTickers = 'OLD,NONE'
    const deps = { ...makeDeps(f), repos: { ...makeDeps(f).repos, priceBarRepo: t.f.priceBarRepo } }
    for (const [ticker, outcome] of Object.entries(outcomes)) await t.f.priceBarRepo.tickers.recordOutcome(ticker, outcome)
    const app = new Hono().route('/api', priceBarsRouter(deps))
    const res = await app.request('/api/price-bars/status')
    expect(((await res.json()) as { tickers: { ticker: string; state: string; why: string | null }[] }).tickers.map((x) => [x.ticker, x.state, x.why])).toEqual([
      ['NONE', 'no-candles', 'nothing-new'], ['OLD', 'behind', 'nothing-new'],
    ])
  })
})
