import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { makePriceBarsDeps, parseOwnerTickers } from '../src/wire/price-bars'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle } from './price-bar-fixture'

const fixture = (name: string) => readFileSync(new URL(`../../../packages/market-data/test/fixtures/${name}.json`, import.meta.url), 'utf8')

describe('parseOwnerTickers', () => {
  test('upper-cases, trims and leaves out what is empty; missing and empty are no ticker', () => {
    expect(parseOwnerTickers('tqqq, NVDA ,,spy')).toEqual(['TQQQ', 'NVDA', 'SPY'])
    expect(parseOwnerTickers('')).toEqual([])
    expect(parseOwnerTickers(undefined)).toEqual([])
    expect(parseOwnerTickers(' , ')).toEqual([])
  })
})

describe('makePriceBarsDeps', () => {
  function setup(settings: Record<string, string> = {}) {
    const f = makePriceBarFakes()
    const urls: string[] = []
    const recorded: unknown[][] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url))
      return new Response(fixture(String(url).includes('interval=1d') ? 'chart-1d-splits' : 'intraday-30m-5d'))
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
    t.f.rows.push({ ...candle('2026-11-02', 0), ticker: 'TQQQ', barSize: '30m' })
    expect(await t.deps.collect('TQQQ', '30m', '5d')).toBe('stored')
    expect(t.urls.map((u) => (u.includes('interval=1d') ? 'daily' : 'intraday'))).toEqual(['daily', 'intraday'])
    expect(t.recorded).toEqual([[{ date: '2024-06-10', numerator: 10, denominator: 1 }]])
  })
})
