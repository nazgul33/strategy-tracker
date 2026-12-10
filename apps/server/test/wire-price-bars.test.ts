import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseIntradayBars } from '@st/market-data/intraday'
import { addTradingDays } from '../src/domain/split-calendar'
import { calendarFactorsOf, makePriceBarsDeps } from '../src/wire/price-bars'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle } from './price-bar-fixture'
import { makeSplitCalendarFake } from './split-calendar-fakes'
import { quietly } from './split-recorder-fixture'

const fixture = (name: string) => readFileSync(new URL(`../../../packages/market-data/test/fixtures/${name}.json`, import.meta.url), 'utf8')

describe('makePriceBarsDeps', () => {
  function setup(settings: Record<string, string> = {}, daily: string = fixture('chart-1d-splits')) {
    const f = makePriceBarFakes()
    const calendar = makeSplitCalendarFake()
    const urls: string[] = []
    const recorded: unknown[][] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url))
      return new Response(String(url).includes('interval=1d') ? daily : fixture('intraday-30m-5d'))
    }) as typeof fetch
    const deps = makePriceBarsDeps({
      repos: { priceBarRepo: f.priceBarRepo, priceSplitRepo: f.priceSplitRepo, splitCalendarRepo: calendar.splitCalendarRepo, settingsRepo: { getAll: async () => settings, set: async () => {} } },
      recordSplits: async (_ticker, reported) => { recorded.push([...reported]); return { recorded: 0, pending: 0 } },
      today: () => '2026-12-01',
      now: () => new Date('2026-12-01T22:00:00Z'),
      fetchImpl,
    })
    return { f, calendar, deps, urls, recorded }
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
    expect(t.recorded.filter((c) => c.length > 0)).toEqual([[{ date: '2024-06-10', numerator: 10, denominator: 1 }]])
  })

  test('a held ticker with nothing overlapping is not released by the daily prices of the same request: terms-changed, held, only guard 3\'s daily request', async () => {
    // the daily series is in one set of terms with the stored candle and the answer: only candles that overlap can end a hold now
    const answer = parseIntradayBars(JSON.parse(fixture('intraday-30m-5d')), '30m').filter((b) => b.session === 'regular' && b.tradeDate < '2026-12-01')
    const lastOf = new Map<string, bigint>()
    for (const b of answer.sort((x, y) => x.startAt - y.startAt)) lastOf.set(b.tradeDate, b.close)
    const first = [...lastOf.values()][0]!
    const days = [['2024-06-07', first] as const, ...lastOf]
    const body = JSON.stringify({
      chart: { error: null, result: [{
        timestamp: days.map(([d]) => Date.parse(`${d}T14:30:00Z`) / 1000),
        indicators: { quote: [{ open: days.map(([, c]) => Number(c) / 10000), high: days.map(([, c]) => Number(c) / 10000), low: days.map(([, c]) => Number(c) / 10000), close: days.map(([, c]) => Number(c) / 10000) }] },
      }] },
    })

    const t = setup({}, body)
    t.f.rows.push({ ...candle('2024-06-07', 0, { close: first }), ticker: 'TQQQ', barSize: '30m' })
    await t.f.priceBarRepo.tickers.hold('TQQQ')
    expect((await quietly(() => t.deps.collect('TQQQ', '30m', '60d'))).out).toBe('terms-changed')
    expect(t.urls.map((u) => (u.includes('interval=1d') ? 'daily' : 'intraday'))).toEqual(['daily', 'intraday'])
    expect((await t.f.priceBarRepo.tickers.get('TQQQ'))?.held).toBe(true)
    expect(t.f.rows).toHaveLength(1)
  })

  describe('the calendar entries the collector looks for', () => {
    const TODAY = '2026-12-01'
    const FIVE_FOR_FOUR = { numerator: 5, denominator: 4 }
    // the entries `calendarFactors` answers for TQQQ today, as [day, numerator, denominator]
    async function factors(rows: Parameters<ReturnType<typeof makeSplitCalendarFake>['seed']>[0], splits: { effectiveOn: string; source: 'provider' | 'owner' }[] = []) {
      const t = setup()
      t.calendar.seed(rows)
      for (const r of splits) t.f.priceSplits.push({ ticker: 'TQQQ', numerator: 2, denominator: 1, recordedAt: '', ...r })
      const out = await calendarFactorsOf({ splitCalendarRepo: t.calendar.splitCalendarRepo, priceSplitRepo: t.f.priceSplitRepo })('TQQQ', TODAY)
      return out.map((e) => [e.effectiveOn, e.numerator, e.denominator])
    }
    const entry = (over: Record<string, unknown> = {}) => ({ ticker: 'TQQQ', effectiveOn: TODAY, ...FIVE_FOR_FOUR, ...over })

    test('an entry with a ratio is listed with its day and ratio; another ticker\'s is not', async () => {
      expect(await factors([entry(), entry({ ticker: 'SOXL' })])).toEqual([[TODAY, 5, 4]])
    })

    test('an entry carries the first sight of the calendar row, in epoch milliseconds', async () => {
      const t = setup()
      const [row] = t.calendar.seed([entry({ firstSeenAt: 1_765_000_000_000 })])
      const [out] = await calendarFactorsOf({ splitCalendarRepo: t.calendar.splitCalendarRepo, priceSplitRepo: t.f.priceSplitRepo })('TQQQ', TODAY)
      expect(row!.firstSeenAt).toBe(1_765_000_000_000)
      expect(out!.firstSeenAtMs).toBe(1_765_000_000_000)
    })

    test('an entry with no ratio is not listed', async () => {
      expect(await factors([entry({ numerator: null, denominator: null })])).toEqual([])
    })

    test('a ratio exactly 3% from 1 is listed, one under it is not (|d - n| * 100 >= 3 * n)', async () => {
      expect(await factors([entry({ numerator: 100, denominator: 103 })])).toEqual([[TODAY, 100, 103]])
      expect(await factors([entry({ numerator: 100, denominator: 102 })])).toEqual([])
      expect(await factors([entry({ numerator: 1000, denominator: 1029 })])).toEqual([]) // 2.9%
      // the other way: 100 for 103 as numerator 103, denominator 100 is 2.9% of the numerator
      expect(await factors([entry({ numerator: 103, denominator: 100 })])).toEqual([])
      expect(await factors([entry({ numerator: 104, denominator: 100 })])).toEqual([[TODAY, 104, 100]])
    })

    test('a dismissed entry and a gone one (missed twice) are not listed; one missed once is', async () => {
      expect(await factors([entry({ dismissedAt: 1 })])).toEqual([])
      expect(await factors([entry({ missed: 2 })])).toEqual([])
      expect(await factors([entry({ missed: 1 })])).toEqual([[TODAY, 5, 4]])
    })

    test('an entry a provider\'s split records (within three trading days) is not listed; an owner\'s split does not record it', async () => {
      expect(await factors([entry()], [{ effectiveOn: TODAY, source: 'provider' }])).toEqual([])
      expect(await factors([entry()], [{ effectiveOn: addTradingDays(TODAY, -3), source: 'provider' }])).toEqual([])
      expect(await factors([entry()], [{ effectiveOn: addTradingDays(TODAY, -4), source: 'provider' }])).toEqual([[TODAY, 5, 4]])
      expect(await factors([entry()], [{ effectiveOn: TODAY, source: 'owner' }])).toEqual([[TODAY, 5, 4]])
    })

    test('an entry dated 61 trading days back is not listed, 60 is', async () => {
      const sixty = addTradingDays(TODAY, -60)
      expect(await factors([entry({ effectiveOn: addTradingDays(TODAY, -61) })])).toEqual([])
      expect(await factors([entry({ effectiveOn: sixty })])).toEqual([[sixty, 5, 4]])
    })

    test('an entry dated 4 trading days ahead is not listed, 3 is', async () => {
      const three = addTradingDays(TODAY, 3)
      expect(await factors([entry({ effectiveOn: addTradingDays(TODAY, 4) })])).toEqual([])
      expect(await factors([entry({ effectiveOn: three })])).toEqual([[three, 5, 4]])
    })

    test('the entries are listed oldest first', async () => {
      const [a, b, c] = [addTradingDays(TODAY, -10), addTradingDays(TODAY, 2), addTradingDays(TODAY, -2)]
      expect(await factors([entry({ effectiveOn: b }), entry({ effectiveOn: a }), entry({ effectiveOn: c, numerator: 3, denominator: 1 })])).toEqual([[a, 5, 4], [c, 3, 1], [b, 5, 4]])
    })

    test('collect holds a ticker whose stored candles come back at the factor of an entry it reads from the repositories, and keeps it held when the entry is dismissed', async () => {
      const fixtureBars = parseIntradayBars(JSON.parse(fixture('intraday-30m-5d')), '30m').filter((b) => b.tradeDate < TODAY)
      const t = setup()
      for (const b of fixtureBars) t.f.rows.push({ ...b, close: (b.close * 5n) / 4n, ticker: 'TQQQ', barSize: '30m' })
      const [row] = t.calendar.seed([entry()])
      expect(await t.deps.collect('TQQQ', '30m', '5d')).toBe('terms-changed')
      expect((await t.f.priceBarRepo.tickers.get('TQQQ'))?.held).toBe(true)
      expect(t.f.rows.length).toBe(fixtureBars.length)

      // not stored in mixed terms, and not released while the candles still come back at the factor; dismissed, the line of 1.4 does not see it
      await t.calendar.splitCalendarRepo.dismiss(row!.id)
      expect((await quietly(() => t.deps.collect('TQQQ', '30m', '5d'))).out).toBe('terms-changed')
      expect((await t.f.priceBarRepo.tickers.get('TQQQ'))?.held).toBe(true)
    })
  })
})
