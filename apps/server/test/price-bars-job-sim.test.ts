import { describe, expect, spyOn, test } from 'bun:test'
import { addDays } from '@st/calendar'
import { Hono } from 'hono'
import { priceBarsRouter } from '../src/http/routes/price-bars'
import { tickerList } from '../src/pipeline/price-bars'
import { makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'
import { WED, setup } from './price-bars-job-fixture'

describe('the candle job and sim tickers', () => {
  test('the list is the runs, then the owner list, then the sim tickers, each once, the first source winning', async () => {
    const t = await setup({ mr: 'AAA', owner: ['BBB', 'AAA'] })
    await t.bars.priceBarRepo.tickers.useForSim('CCC', WED)
    await t.bars.priceBarRepo.tickers.useForSim('BBB', WED)
    const list = await tickerList(t.deps, t.priceBars.ownerTickers, async () => ['CCC', 'BBB'], 'price bars')
    expect(list).toEqual({
      tickers: [
        { ticker: 'AAA', source: 'run' },
        { ticker: 'BBB', source: 'owner' },
        { ticker: 'CCC', source: 'sim' },
      ],
      runsFailed: false,
    })
  })

  test('a sim list that throws is logged and counts as none', async () => {
    const t = await setup({ mr: 'AAA', owner: ['BBB'] })
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const list = await tickerList(t.deps, t.priceBars.ownerTickers, async () => { throw new Error('db down') }, 'price bars')
      expect(list).toEqual({ tickers: [{ ticker: 'AAA', source: 'run' }, { ticker: 'BBB', source: 'owner' }], runsFailed: false })
      expect(err.mock.calls.some((c) => String(c[0]).includes('sim list failed'))).toBe(true)
    } finally {
      err.mockRestore()
    }
  })

  test('a run of the job serves a sim ticker like any other: ensure with source sim, a 5d fetch', async () => {
    const t = await setup()
    await t.bars.priceBarRepo.tickers.useForSim('SIMX', WED)
    await t.seedTicker('SIMX', 1, 0) // backfilled already: a plain 5d fetch
    expect(await t.run()).toMatchObject({ tickers: 1, stored: 1, outcomes: { SIMX: 'stored' } })
    expect(t.forTicker('SIMX')).toEqual(['30m 5d'])
    expect((await t.bars.priceBarRepo.tickers.get('SIMX'))).not.toBeNull()
    expect((await t.bars.priceBarRepo.status()).find((r) => r.ticker === 'SIMX')?.source).toBe('sim')
  })

  test('a sim ticker with no row yet is ensured with source sim and backfilled', async () => {
    const t = await setup()
    // the list reads the repository's sim days, so the ticker needs its row first; ensure keeps the first source
    await t.bars.priceBarRepo.tickers.useForSim('NEWS', WED)
    expect(await t.run()).toMatchObject({ tickers: 1, backfilled: 1 })
    expect(t.forTicker('NEWS')).toEqual(['30m 60d', '1h 730d'])
    expect((await t.bars.priceBarRepo.status()).find((r) => r.ticker === 'NEWS')?.source).toBe('sim')
  })
})

describe('GET /api/price-bars/status and sim tickers', () => {
  test('not-collected for a sim ticker whose last sim is 60 days old, collected for one 59 days old', async () => {
    const f = makeFakes() // today is 2026-11-10
    const deps = makeDeps(f)
    const today = deps.today()
    for (const [ticker, age] of [['OLDX', 60], ['NEWX', 59]] as const) {
      await f.bars.priceBarRepo.tickers.useForSim(ticker, addDays(today, -age))
      await f.bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
      f.bars.rows.push({ ...candle('2026-11-09', 0), ticker, barSize: '30m' })
    }
    const app = new Hono().route('/api', priceBarsRouter(deps))
    const body = (await (await app.request('/api/price-bars/status')).json()) as { tickers: { ticker: string; state: string }[] }
    const state = Object.fromEntries(body.tickers.map((x) => [x.ticker, x.state]))
    expect(state).toEqual({ NEWX: 'ok', OLDX: 'not-collected' })
  })
})
