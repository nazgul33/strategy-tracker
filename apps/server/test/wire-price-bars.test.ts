import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseIntradayBars } from '@st/market-data/intraday'
import { makePriceBarsDeps } from '../src/wire/price-bars'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle } from './price-bar-fixture'
import { quietly } from './split-recorder-fixture'

const fixture = (name: string) => readFileSync(new URL(`../../../packages/market-data/test/fixtures/${name}.json`, import.meta.url), 'utf8')

describe('makePriceBarsDeps', () => {
  function setup(settings: Record<string, string> = {}, daily: string = fixture('chart-1d-splits')) {
    const f = makePriceBarFakes()
    const urls: string[] = []
    const recorded: unknown[][] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url))
      return new Response(String(url).includes('interval=1d') ? daily : fixture('intraday-30m-5d'))
    }) as typeof fetch
    const deps = makePriceBarsDeps({
      repos: { priceBarRepo: f.priceBarRepo, settingsRepo: { getAll: async () => settings, set: async () => {} } },
      recordSplits: async (_ticker, reported) => { recorded.push([...reported]); return { recorded: 0, pending: 0 } },
      today: () => '2026-12-01',
      now: () => new Date('2026-12-01T22:00:00Z'),
      fetchImpl,
    })
    return { f, deps, urls, recorded }
  }

  test('the owner list is read from the settings key barTickers on every call', async () => {
    const settings: Record<string, string> = { barTickers: 'aaa,bbb' }
    const t = setup(settings)
    expect(await t.deps.ownerTickers()).toEqual(['AAA', 'BBB'])
    settings.barTickers = 'CCC'
    expect(await t.deps.ownerTickers()).toEqual(['CCC'])
    delete settings.barTickers
    expect(await t.deps.ownerTickers()).toEqual([])
  })

  test('a stored list that is not usable counts as none and is logged once per call; an empty one is none and not logged', async () => {
    const settings: Record<string, string> = { barTickers: 'AAA,BB$' }
    const t = setup(settings)
    const { out, logged } = await quietly(() => t.deps.ownerTickers())
    expect(out).toEqual([])
    expect(logged).toBe(1)
    settings.barTickers = ''
    expect(await quietly(() => t.deps.ownerTickers())).toMatchObject({ out: [], logged: 0 })
  })

  test('collect stores the provider\'s answer through the collector, with the real repository surface', async () => {
    const t = setup()
    expect(await t.deps.collect('TQQQ', '30m', '5d')).toBe('stored')
    expect(t.urls).toHaveLength(1)
    expect(t.urls[0]).toContain('interval=30m&range=5d')
    expect(t.f.rows.length).toBeGreaterThan(100)
    expect(t.f.rows.every((r) => r.ticker === 'TQQQ' && r.barSize === '30m')).toBe(true)
    expect(t.deps.repo).toBe(t.f.priceBarRepo)
  })

  test('the daily request that guard 3 makes gives the recorder the splits of the daily answer', async () => {
    const t = setup()
    t.f.rows.push({ ...candle('2026-09-01', 0), ticker: 'TQQQ', barSize: '30m' })
    expect(await t.deps.collect('TQQQ', '30m', '60d')).toBe('stored')
    expect(t.urls.map((u) => (u.includes('interval=1d') ? 'daily' : 'intraday'))).toEqual(['daily', 'intraday'])
    expect(t.recorded).toEqual([[{ date: '2024-06-10', numerator: 10, denominator: 1 }]])
  })

  test('a held ticker with nothing overlapping is judged by the bars of the same daily request: its closes by date, in myriadths', async () => {
    // a daily series in one set of terms: the old stored day, then the close of the last regular candle of each earlier day of the answer
    const answer = parseIntradayBars(JSON.parse(fixture('intraday-30m-5d')), '30m').filter((b) => b.session === 'regular' && b.tradeDate < '2026-12-01')
    const lastOf = new Map<string, bigint>()
    for (const b of answer.sort((x, y) => x.startAt - y.startAt)) lastOf.set(b.tradeDate, b.close)
    const first = [...lastOf.values()][0]!
    const days = [['2024-06-07', first] as const, ...lastOf]
    const body = () => JSON.stringify({
      chart: { error: null, result: [{
        timestamp: days.map(([d]) => Date.parse(`${d}T14:30:00Z`) / 1000),
        indicators: { quote: [{ open: days.map(([, c]) => Number(c) / 10000), high: days.map(([, c]) => Number(c) / 10000), low: days.map(([, c]) => Number(c) / 10000), close: days.map(([, c]) => Number(c) / 10000) }] },
      }] },
    })

    const t = setup({}, body())
    t.f.rows.push({ ...candle('2024-06-07', 0, { close: first }), ticker: 'TQQQ', barSize: '30m' })
    await t.f.priceBarRepo.tickers.hold('TQQQ')
    expect(await t.deps.collect('TQQQ', '30m', '60d')).toBe('stored')
    expect(t.urls.map((u) => (u.includes('interval=1d') ? 'daily' : 'intraday'))).toEqual(['daily', 'intraday'])
    expect((await t.f.priceBarRepo.tickers.get('TQQQ'))?.held).toBe(false)

    // the stored candle is at twice the daily close of its date: the bars were read by date, in myriadths
    const other = setup({}, body())
    other.f.rows.push({ ...candle('2024-06-07', 0, { close: first * 2n }), ticker: 'TQQQ', barSize: '30m' })
    await other.f.priceBarRepo.tickers.hold('TQQQ')
    expect((await quietly(() => other.deps.collect('TQQQ', '30m', '60d'))).out).toBe('terms-changed')
    expect((await other.f.priceBarRepo.tickers.get('TQQQ'))?.held).toBe(true)
  })
})
