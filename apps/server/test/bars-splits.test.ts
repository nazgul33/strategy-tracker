import { describe, test, expect, beforeEach, spyOn } from 'bun:test'
import { MarketDataError, type SplitEvent } from '@st/market-data'
import { makeCachedBarReader } from '../src/market/bars'
import { makeSplitRecorder, type RecordSplits } from '../src/market/splits'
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
    const state = { pending, broken: false, seen: [] as { ticker: string; splits: readonly SplitEvent[]; stored: number }[] }
    const recordSplits: RecordSplits = async (ticker, splits) => {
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
    expect(r.seen.length).toBe(1) // an answer that reports no split does not reach the recorder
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

  test('records splits reported by the uncached tail request too', async () => {
    today = '2026-01-09'
    const split = { date: '2026-01-09', numerator: 1, denominator: 4 }
    up.state.splits = [split]
    const r = withRecorder()
    expect((await r.read('AAPL', '2026-01-05', '2026-01-09')).map((b) => b.date)).toContain('2026-01-09')
    expect(r.seen).toEqual([{ ticker: 'AAPL', splits: [split], stored: 4 }]) // the gap answer ends before the split
    r.pending = 1
    await expect(r.read('AAPL', '2026-01-05', '2026-01-09')).rejects.toMatchObject({ kind: 'http' })
  })

  test('with the real recorder, a split older than every stored price is recorded without a refresh, then the gap is stored', async () => {
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'AAPL', tradeDate: '2026-03-02', close: 1n }])
    up.state.splits = [{ date: '2026-01-07', numerator: 2, denominator: 1 }]
    const refreshes: string[][] = []
    const recordSplits = makeSplitRecorder({
      fetchBars: async (...asked) => { refreshes.push(asked); return up(...asked) }, repos: f.repos, today: () => today,
    })
    const read = makeCachedBarReader({ upstream: up, repos: f.repos, today: () => today, recordSplits })
    expect((await read('AAPL', '2026-01-05', '2026-01-09')).length).toBe(5)
    expect(refreshes).toEqual([])
    expect(f.priceSplits).toMatchObject([{ ticker: 'AAPL', effectiveOn: '2026-01-07', numerator: 2, denominator: 1, source: 'provider' }])
    expect(f.priceHistory.length).toBe(6)
  })
})
