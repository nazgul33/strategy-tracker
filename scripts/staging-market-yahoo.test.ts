import { describe, expect, test } from 'bun:test'
import { fetchIntradayBars } from '../packages/market-data/src/intraday'
import { toMyriadths } from '../packages/market-data/src/provider'
import { fetchDailyBarsAndSplits, fetchLastClose, fetchPreMarketPrice } from '../packages/market-data/src/yahoo'
import {
  baseCloseCents, closeOn, emptyState, nyEpoch, sessionWindows, tickerState, type FakeSplit, type MarketState, type TickerState,
} from './staging-market-model'
import { chartAnswer } from './staging-market-yahoo'

const NOW = new Date('2026-12-22T10:10:00Z')
const TODAY = '2026-12-22'
const PREV = '2026-12-21'

function chartFetch(state: MarketState, now: Date): typeof fetch {
  return (async (input: unknown) => {
    const url = new URL(String(input))
    const ticker = decodeURIComponent(url.pathname.split('/').at(-1)!)
    const answer = chartAnswer(ticker, url, state, now)
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

const stateOf = (ticker: string, ts: Partial<TickerState>): MarketState => ({ tickers: { [ticker]: { quiet: [], splits: [], drift: 1, ...ts } }, listed: [] })
const plain = (ticker: string): TickerState => tickerState(emptyState(), ticker)
const split = (reported: boolean): FakeSplit => ({ on: TODAY, numerator: 2, denominator: 1, reported })

describe('the staging market model', () => {
  test('nyEpoch is New York wall time in winter and summer', () => {
    expect(nyEpoch('2026-12-22', '04:00')).toBe(Date.parse('2026-12-22T09:00:00Z') / 1000)
    expect(nyEpoch('2026-07-01', '04:00')).toBe(Date.parse('2026-07-01T08:00:00Z') / 1000)
  })

  test('the early close day ends the regular session at 13:00', () => {
    const windows = sessionWindows('2026-12-24')
    expect(windows.find((w) => w.session === 'regular')!.end).toBe(nyEpoch('2026-12-24', '13:00'))
    expect(windows.find((w) => w.session === 'post')!.end).toBe(nyEpoch('2026-12-24', '17:00'))
  })

  test('base closes are even cents near the base', () => {
    const seen = new Set<number>()
    let d = '2026-11-01'
    for (let i = 0; i < 30; i++) {
      const c = baseCloseCents('STGA', d)
      expect(c % 2).toBe(0)
      expect(c).toBeGreaterThanOrEqual(4990)
      expect(c).toBeLessThanOrEqual(5010)
      seen.add(c)
      d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    }
    expect(seen.size).toBeGreaterThanOrEqual(2)
  })
})

describe('the staging market answers, read by the real parsers', () => {
  test('daily bars before the open stop at the previous trading day', async () => {
    const ts = plain('STGA')
    const { bars, splits } = await fetchDailyBarsAndSplits('STGA', '2026-12-01', TODAY, chartFetch(emptyState(), NOW))
    expect(bars.at(-1)!.date).toBe(PREV)
    expect(bars.length).toBeGreaterThan(10)
    for (const bar of bars) expect(bar.close).toBe(toMyriadths(closeOn('STGA', ts, bar.date)))
    expect(splits).toEqual([])
  })

  test("today's daily bar exists from the open", async () => {
    const f = chartFetch(emptyState(), new Date('2026-12-22T14:30:00Z'))
    const { bars } = await fetchDailyBarsAndSplits('STGA', '2026-12-01', TODAY, f)
    expect(bars.at(-1)!.date).toBe(TODAY)
    expect(bars.at(-1)!.close).toBe(toMyriadths(closeOn('STGA', plain('STGA'), TODAY)))
  })

  test("the last close is the previous trading day's", async () => {
    const last = await fetchLastClose('STGA', chartFetch(emptyState(), NOW))
    expect(last.date).toBe(PREV)
    expect(last.close).toBe(toMyriadths(closeOn('STGA', plain('STGA'), PREV)))
    expect(last.bars.length).toBe(9)
  })

  test('a normal pre-market price equals the last close', async () => {
    expect(await fetchPreMarketPrice('STGA', TODAY, chartFetch(emptyState(), NOW))).toBe(toMyriadths(closeOn('STGA', plain('STGA'), PREV)))
  })

  test('a quiet day has no pre-market price and no pre-market candle of the day', async () => {
    const f = chartFetch(stateOf('STGA', { quiet: [TODAY] }), NOW)
    expect(await fetchPreMarketPrice('STGA', TODAY, f)).toBeNull()
    const { bars } = await fetchIntradayBars('STGA', '30m', '5d', f)
    expect(bars.filter((b) => b.tradeDate === TODAY)).toEqual([])
    const prev = bars.filter((b) => b.tradeDate === PREV)
    expect(prev.length).toBe(32)
    expect(prev.filter((b) => b.session === 'pre').length).toBe(11)
    expect(prev.filter((b) => b.session === 'regular').length).toBe(13)
    expect(prev.filter((b) => b.session === 'post').length).toBe(8)
  })

  test("a jump halves today's prices and leaves the history", async () => {
    const f = chartFetch(stateOf('STGA', { splits: [split(false)] }), NOW)
    const ts = plain('STGA')
    const prevClose = toMyriadths(closeOn('STGA', ts, PREV))
    expect(await fetchPreMarketPrice('STGA', TODAY, f)).toBe(prevClose / 2n)
    const daily = await fetchDailyBarsAndSplits('STGA', '2026-12-01', TODAY, f)
    for (const bar of daily.bars) expect(bar.close).toBe(toMyriadths(closeOn('STGA', ts, bar.date)))
    expect(daily.splits).toEqual([])
    const candles = await fetchIntradayBars('STGA', '30m', '5d', f)
    const pre = candles.bars.filter((b) => b.tradeDate === TODAY && b.session === 'pre')
    expect(pre.length).toBeGreaterThan(0)
    for (const b of pre) expect(b.close).toBe(prevClose / 2n)
    expect(candles.splits).toEqual([])
  })

  test('a reported split carries the event and adjusts the history', async () => {
    const f = chartFetch(stateOf('STGA', { splits: [split(true)] }), NOW)
    const expected = [{ date: TODAY, numerator: 2, denominator: 1 }]
    const daily = await fetchDailyBarsAndSplits('STGA', '2026-12-01', TODAY, f)
    expect(daily.splits).toEqual(expected)
    expect(daily.bars.at(-1)!.date).toBe(PREV)
    expect(daily.bars.at(-1)!.close).toBe(toMyriadths(closeOn('STGA', plain('STGA'), PREV)) / 2n)
    expect((await fetchIntradayBars('STGA', '30m', '5d', f)).splits).toEqual(expected)
    expect((await fetchLastClose('STGA', f)).splits).toEqual(expected)
  })

  test('a drift multiplies every price with no event', async () => {
    const f = chartFetch(stateOf('STGA', { drift: 1.5 }), NOW)
    const last = await fetchLastClose('STGA', f)
    expect(last.close).toBe(toMyriadths(closeOn('STGA', plain('STGA'), PREV) * 1.5))
    expect(last.splits).toEqual([])
  })

  test('730 trading days of 1-hour candles on the grid', async () => {
    const f = chartFetch(emptyState(), NOW)
    const ts = plain('STGA')
    const { bars } = await fetchIntradayBars('STGA', '1h', '730d', f)
    const dates = [...new Set(bars.map((b) => b.tradeDate))]
    expect(dates.length).toBe(730)
    expect(dates.at(-1)).toBe(TODAY)
    const nowSec = Math.floor(NOW.getTime() / 1000)
    const today = bars.filter((b) => b.tradeDate === TODAY)
    expect(today.length).toBeGreaterThan(0)
    for (const b of today) expect(b.startAt).toBeLessThanOrEqual(nowSec)
    const lastRegular = bars.filter((b) => b.tradeDate === PREV && b.session === 'regular').at(-1)!
    expect(lastRegular.close).toBe(toMyriadths(closeOn('STGA', ts, PREV)))
  })

  test('a closed day has no pre-market price', async () => {
    const f = chartFetch(emptyState(), new Date('2026-12-19T15:00:00Z'))
    expect(await fetchPreMarketPrice('STGA', '2026-12-19', f)).toBeNull()
    expect((await fetchLastClose('STGA', f)).date).toBe('2026-12-18')
  })

  test('a probe ticker is served from base 1000', async () => {
    const last = await fetchLastClose('STGP1A2B3C', chartFetch(emptyState(), NOW))
    expect(last.close).toBe(toMyriadths(closeOn('STGP1A2B3C', plain('STGP1A2B3C'), PREV)))
    expect(last.close).toBeGreaterThanOrEqual(99_000n)
    expect(last.close).toBeLessThanOrEqual(101_000n)
  })

  test('an unknown query is a 400', () => {
    const answer = chartAnswer('STGA', new URL('https://query1.finance.yahoo.com/v8/finance/chart/STGA?interval=5m&range=1d'), emptyState(), NOW)
    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({ chart: { result: null, error: { code: 'Bad Request', description: 'not served by the staging market' } } })
  })
})
