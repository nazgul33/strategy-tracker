import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { Hono } from 'hono'
import { priceBarsRouter } from '../src/http/routes/price-bars'
import { tickerList } from '../src/pipeline/bar-ticker-list'
import { sweepSplits } from '../src/pipeline/split-sweep'
import { makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'
import { setup } from './price-bars-job-fixture'
import { setup as setupDay } from './vr-day-fixture'

afterEach(() => { (console.error as { mockRestore?: () => void }).mockRestore?.() })

const down = async () => { throw new Error('db down') }
const lines = (err: { mock: { calls: unknown[][] } }): string[] => err.mock.calls.map((c) => c.map(String).join(' '))

describe('a failing run list and the stored run tickers', () => {
  test('a throwing IB list keeps a stored run ticker served, after the list, logged under price bars', async () => {
    const t = await setup({ mr: 'MMM', owner: ['AAA'] })
    await t.bars.priceBarRepo.tickers.ensure('STO', 'run')
    t.f.repos.ibRunRepo.list = down
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const result = await t.run()
    expect(lines(err).filter((l) => l.includes('run list failed:'))).toEqual(['price bars: run list failed: IB Error: db down'])
    expect(t.calls.filter((c) => c[1] === '30m').map((c) => c[0])).toEqual(['MMM', 'AAA', 'STO'])
    expect(result).toMatchObject({ tickers: 3 })
    expect((await t.bars.priceBarRepo.status()).find((r) => r.ticker === 'STO')).toMatchObject({ source: 'run', lastOutcome: 'stored' })
  })

  test('a stored run ticker is not read while every run list can be read', async () => {
    const t = await setup({ mr: 'MMM', owner: ['AAA'] })
    await t.bars.priceBarRepo.tickers.ensure('STO', 'run')
    const withSource = spyOn(t.bars.priceBarRepo.tickers, 'withSource')
    await t.run()
    expect(withSource).not.toHaveBeenCalled()
    expect(t.calls.filter((c) => c[1] === '30m').map((c) => c[0])).toEqual(['MMM', 'AAA'])
  })

  test('the status route reads that ticker as collected, not not-collected; its line carries price-bars status', async () => {
    const f = makeFakes()
    await f.bars.priceBarRepo.tickers.ensure('STO', 'run')
    await f.bars.priceBarRepo.tickers.markBackfilled('STO', '30m')
    f.bars.rows.push({ ...candle('2026-11-09', 0), ticker: 'STO', barSize: '30m' })
    f.repos.ibRunRepo.list = down
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const app = new Hono().route('/api', priceBarsRouter(makeDeps(f)))
    const body = (await (await app.request('/api/price-bars/status')).json()) as { tickers: { ticker: string; state: string }[] }
    expect(body.tickers.map((x) => [x.ticker, x.state])).toEqual([['STO', 'ok']])
    expect(lines(err)).toEqual(['price-bars status: run list failed: IB Error: db down'])
  })

  test('with the run lists readable, a stored run ticker no run keeps reads not-collected', async () => {
    const f = makeFakes()
    await f.bars.priceBarRepo.tickers.ensure('STO', 'run')
    await f.bars.priceBarRepo.tickers.markBackfilled('STO', '30m')
    f.bars.rows.push({ ...candle('2026-11-09', 0), ticker: 'STO', barSize: '30m' })
    const app = new Hono().route('/api', priceBarsRouter(makeDeps(f)))
    const body = (await (await app.request('/api/price-bars/status')).json()) as { tickers: { ticker: string; state: string }[] }
    expect(body.tickers.map((x) => [x.ticker, x.state])).toEqual([['STO', 'not-collected']])
  })

  test('the sweep logs a failing run list under split sweep', async () => {
    const t = await setupDay({ today: () => '2026-12-06', now: () => new Date('2026-12-06T17:00:00Z') }, { mr: 'MRA' })
    t.deps.splitSweep = { fetchBars: async () => ({ bars: [], splits: [] }) }
    t.deps.recordSplits = async () => ({ recorded: 0, pending: 0 })
    t.deps.priceBars = {
      repo: t.f.repos.priceBarRepo, collect: async () => 'stored', ownerTickers: async () => [],
      settings: { getAll: async () => ({}), set: async () => {} },
    }
    t.f.repos.ibRunRepo.list = down
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(typeof (await sweepSplits(t.deps))).toBe('object')
    } finally { log.mockRestore() }
    expect(lines(err).filter((l) => l.includes('run list failed:'))).toEqual(['split sweep: run list failed: IB Error: db down'])
  })

  test('owner and sim list failures carry the label', async () => {
    const t = await setup({ mr: 'MMM' })
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const list = await tickerList(t.deps, async () => { throw new Error('owner down') }, async () => { throw new Error('sim down') }, 'split decisions')
    expect(list).toEqual({ tickers: [{ ticker: 'MMM', source: 'run' }], runsFailed: false })
    expect(lines(err)).toEqual(['split decisions: owner list failed: Error: owner down', 'split decisions: sim list failed: Error: sim down'])
    // a failing sim list keeps the tickers of the other lists
    const rest = await tickerList(t.deps, async () => ['BBB'], async () => { throw new Error('sim down') }, 'split decisions')
    expect(rest.tickers).toEqual([{ ticker: 'MMM', source: 'run' }, { ticker: 'BBB', source: 'owner' }])
  })

  test('runsFailed is true when any one of the three run lists threw', async () => {
    spyOn(console, 'error').mockImplementation(() => {})
    for (const which of ['runRepo', 'vrRunRepo', 'ibRunRepo'] as const) {
      const t = await setup({ mr: 'MMM' })
      t.f.repos[which].list = down
      expect((await tickerList(t.deps, async () => [], async () => [], 'price bars')).runsFailed).toBe(true)
    }
  })

  test('with withSource throwing too, the job serves the list as given and logs once', async () => {
    const t = await setup({ mr: 'MMM', owner: ['AAA'] })
    t.f.repos.ibRunRepo.list = down
    t.bars.priceBarRepo.tickers.withSource = down
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const result = await t.run()
    expect(typeof result).toBe('object')
    expect(t.calls.filter((c) => c[1] === '30m').map((c) => c[0])).toEqual(['MMM', 'AAA'])
    expect(lines(err).filter((l) => l.includes('stored run tickers could not be read:'))).toEqual(['price bars: stored run tickers could not be read: Error: db down'])
  })
})
