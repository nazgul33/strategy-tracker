import { describe, test, expect, beforeEach, spyOn } from 'bun:test'
import { MarketDataError, type SplitEvent } from '@st/market-data'
import { makeCachedBarReader } from '../src/market/bars'
import { makeSplitRecorder, type RecordSplits, type RecordSplitsOptions } from '../src/market/splits'
import { makeUpstream } from './bars-fakes'
import { makeFakes } from './http-fakes'

describe('makeCachedBarReader and reported splits', () => {
  let f: ReturnType<typeof makeFakes>
  let up: ReturnType<typeof makeUpstream>
  let today: string

  beforeEach(() => {
    f = makeFakes()
    up = makeUpstream()
    today = '2026-06-01'
  })

  // A reader whose recorder notes each call (and how many prices were stored by then), then answers `pending` or throws.
  function withRecorder(pending = 0) {
    const state = { pending, broken: false, seen: [] as { ticker: string; splits: readonly SplitEvent[]; stored: number }[], opts: [] as (RecordSplitsOptions | undefined)[] }
    const recordSplits: RecordSplits = async (ticker, splits, opts) => {
      state.opts.push(opts)
      state.seen.push({ ticker, splits, stored: f.priceHistory.length })
      if (state.broken) throw new Error('recorder broke')
      return { recorded: splits.length - state.pending, pending: state.pending }
    }
    return Object.assign(state, { read: makeCachedBarReader({ upstream: up, repos: f.repos, today: () => today, recordSplits }) })
  }

  test('hands a gap answer\'s splits to the recorder before storing its bars', async () => {
    const split = { date: '2026-01-07', numerator: 2, denominator: 1 }
    up.state.splits = [split]
    const r = withRecorder()
    expect((await r.read('AAPL', '2026-01-05', '2026-01-16')).length).toBe(10)
    expect(r.seen).toEqual([{ ticker: 'AAPL', splits: [split], stored: 0 }])
    expect(f.priceHistory.length).toBe(10)
    await r.read('AAPL', '2026-01-19', '2026-01-23')
    expect(r.seen.map((x) => x.splits)).toEqual([[split], []]) // an answer that reports no split reaches the recorder with []
  })

  test('the gap pieces hand their splits as quiet, the tail not', async () => {
    today = '2026-01-09'
    const r = withRecorder()
    await r.read('AAPL', '2026-01-05', '2026-01-09')
    expect(up.state.ranges).toEqual([['2026-01-09', '2026-01-09'], ['2026-01-05', '2026-01-08']]) // the tail, then the gap
    expect(r.opts).toEqual([undefined, { quiet: true }])
  })

  test('throws MarketDataError http and stores nothing from the answer while a split is pending', async () => {
    up.state.splits = [{ date: '2026-01-07', numerator: 2, denominator: 1 }]
    const r = withRecorder(1)
    const err = await r.read('AAPL', '2026-01-05', '2026-01-09').catch((e) => e)
    expect(err).toBeInstanceOf(MarketDataError)
    expect(err.kind).toBe('http')
    r.broken = true // a recorder that throws counts the same
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(r.read('AAPL', '2026-01-05', '2026-01-09')).rejects.toMatchObject({ kind: 'http' })
      expect(error).toHaveBeenCalledTimes(1)
    } finally { error.mockRestore() }
    expect(f.priceHistory.length).toBe(0)
    expect(f.coverage.length).toBe(0)
    Object.assign(r, { pending: 0, broken: false }) // the next read asks again; once the split is recorded its bars are stored
    expect((await r.read('AAPL', '2026-01-05', '2026-01-09')).length).toBe(5)
    expect(f.priceHistory.length).toBe(5)
  })

  test('a pending split of the ticker holds an answer that reports none: http error, nothing stored', async () => {
    up.state.splits = []
    const r = withRecorder(1)
    const err = await r.read('AAPL', '2026-01-05', '2026-01-09').catch((e) => e)
    expect(err).toBeInstanceOf(MarketDataError)
    expect(err.kind).toBe('http')
    expect(r.seen.map((x) => x.splits)).toEqual([[]])
    expect(f.priceHistory.length).toBe(0)
    expect(f.coverage.length).toBe(0)
  })

  test('records splits reported by the uncached tail request too', async () => {
    today = '2026-01-09'
    const split = { date: '2026-01-09', numerator: 1, denominator: 4 }
    up.state.splits = [split]
    const r = withRecorder()
    expect((await r.read('AAPL', '2026-01-05', '2026-01-09')).map((b) => b.date)).toContain('2026-01-09')
    expect(r.seen.filter((x) => x.splits.length > 0)).toEqual([{ ticker: 'AAPL', splits: [split], stored: 0 }]) // the tail is asked for before the gap is stored
    expect(f.priceHistory.length).toBe(4)
    r.pending = 1
    await expect(r.read('AAPL', '2026-01-05', '2026-01-09')).rejects.toMatchObject({ kind: 'http' })
  })

  // The real recorder behind the reader: `refreshes` lists the recorder's own fetches, `told` the split days it ran the steps for and what it told them.
  function withRealRecorder() {
    const state = { refreshes: [] as string[][], told: [] as { day: string; announce: boolean; alone: boolean }[], failRefresh: false }
    const recordSplits = makeSplitRecorder({
      cycleStarts: async () => [],
      fetchBars: async (...asked) => {
        state.refreshes.push(asked)
        if (state.failRefresh) throw new MarketDataError('http')
        return up(...asked)
      },
      repos: f.repos,
      today: () => today,
      onRecorded: async (split, ctx) => { state.told.push({ day: split.effectiveOn, announce: ctx.announce, alone: ctx.alone }) },
    })
    return Object.assign(state, { read: makeCachedBarReader({ upstream: up, repos: f.repos, today: () => today, recordSplits }) })
  }

  test('with the real recorder, a split older than every stored price is recorded without a refresh, then the gap is stored', async () => {
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'AAPL', tradeDate: '2026-03-02', close: 1n }])
    up.state.splits = [{ date: '2026-01-07', numerator: 2, denominator: 1 }]
    const r = withRealRecorder()
    expect((await r.read('AAPL', '2026-01-05', '2026-01-09')).length).toBe(5)
    expect(r.refreshes).toEqual([])
    expect(f.priceSplits).toMatchObject([{ ticker: 'AAPL', effectiveOn: '2026-01-07', numerator: 2, denominator: 1, source: 'provider' }])
    expect(f.priceHistory.length).toBe(6)
  })

  test('a read across two years records the later year\'s split without a refresh or an announcement', async () => {
    up.state.splits = [{ date: '2026-01-07', numerator: 2, denominator: 1 }]
    const r = withRealRecorder()
    const bars = await r.read('AAPL', '2025-12-29', '2026-01-09')
    expect(bars.map((b) => b.date)).toEqual([
      '2025-12-29', '2025-12-30', '2025-12-31', '2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09',
    ])
    expect(f.priceSplits).toMatchObject([{ ticker: 'AAPL', effectiveOn: '2026-01-07', numerator: 2, denominator: 1, source: 'provider' }])
    expect(r.refreshes).toEqual([])
    expect(r.told).toEqual([{ day: '2026-01-07', announce: false, alone: true }])
    expect(f.priceHistory.map((x) => x.tradeDate).sort()).toEqual(bars.map((b) => b.date))
    expect(await f.repos.barCoverageRepo.list('AAPL')).toEqual([{ fromDate: '2025-12-29', toDate: '2026-01-09' }])
  })

  test('a failed refresh in the newer piece leaves no price dated before the split stored from this read', async () => {
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'AAPL', tradeDate: '2025-11-28', close: 1n }])
    up.state.splits = [{ date: '2026-01-07', numerator: 2, denominator: 1 }]
    const r = withRealRecorder()
    r.failRefresh = true
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const err = await r.read('AAPL', '2025-12-29', '2026-01-09').catch((e) => e)
      expect(err).toBeInstanceOf(MarketDataError)
      expect(err.kind).toBe('http')
      expect(error).toHaveBeenCalledTimes(1) // the recorder's line for the split it could not record
    } finally { error.mockRestore() }
    expect(r.refreshes).toEqual([['AAPL', '2025-11-28', '2026-05-29']])
    expect(f.priceSplits).toEqual([])
    expect(f.priceHistory.map((x) => x.tradeDate)).toEqual(['2025-11-28'])
    expect(f.coverage).toEqual([])
  })

  test('a first read on the split day records today\'s split without a refresh or an announcement', async () => {
    today = '2026-01-09'
    up.state.splits = [{ date: '2026-01-09', numerator: 2, denominator: 1 }]
    const r = withRealRecorder()
    const bars = await r.read('AAPL', '2026-01-05', '2026-01-09')
    expect(bars.map((b) => b.date)).toEqual(['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09'])
    expect(up.state.ranges).toEqual([['2026-01-09', '2026-01-09'], ['2026-01-05', '2026-01-08']]) // the tail, then the gap
    expect(f.priceSplits).toMatchObject([{ ticker: 'AAPL', effectiveOn: '2026-01-09', numerator: 2, denominator: 1, source: 'provider' }])
    expect(r.refreshes).toEqual([])
    expect(r.told).toEqual([{ day: '2026-01-09', announce: false, alone: true }])
    expect(f.priceHistory.map((x) => x.tradeDate).sort()).toEqual(['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08'])
    expect(await f.repos.barCoverageRepo.list('AAPL')).toEqual([{ fromDate: '2026-01-05', toDate: '2026-01-08' }])
  })

  test('a failed refresh for a split the tail reports leaves nothing of this read stored', async () => {
    today = '2026-01-09'
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'AAPL', tradeDate: '2025-12-31', close: 1n }])
    up.state.splits = [{ date: '2026-01-09', numerator: 2, denominator: 1 }]
    const r = withRealRecorder()
    r.failRefresh = true
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const err = await r.read('AAPL', '2026-01-05', '2026-01-09').catch((e) => e)
      expect(err).toBeInstanceOf(MarketDataError)
      expect(err.kind).toBe('http')
      expect(error).toHaveBeenCalledTimes(1) // the recorder's line for the split it could not record
    } finally { error.mockRestore() }
    expect(r.refreshes).toEqual([['AAPL', '2025-12-31', '2026-01-08']])
    expect(up.state.ranges).toEqual([['2026-01-09', '2026-01-09']]) // no gap was asked for
    expect(f.priceSplits).toEqual([])
    expect(f.priceHistory.map((x) => x.tradeDate)).toEqual(['2025-12-31'])
    expect(f.coverage).toEqual([])
  })

  test('asks for gap pieces newest year first', async () => {
    const r = withRealRecorder()
    const bars = await r.read('AAPL', '2024-06-03', '2026-03-31')
    expect(up.state.ranges).toEqual([['2026-01-02', '2026-03-31'], ['2025-01-02', '2025-12-31'], ['2024-06-03', '2024-12-31']])
    const dates = bars.map((b) => b.date)
    expect(dates).toEqual([...dates].sort()) // the answer is still ascending
    expect(dates[0]).toBe('2024-06-03')
    expect(await f.repos.barCoverageRepo.list('AAPL')).toEqual([{ fromDate: '2024-06-03', toDate: '2026-03-31' }])
  })
})
