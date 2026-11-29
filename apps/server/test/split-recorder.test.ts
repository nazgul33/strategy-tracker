import { describe, it, expect, spyOn } from 'bun:test'
import { isTradingDay } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import type { NewPriceSplit } from '../src/domain/repo-types'
import { makeSplitRecorder } from '../src/market/splits'
import { day } from './bars-fakes'
import { makeFakes } from './http-fakes'

const OLD = 200_000n // a stored close before the refresh
const NEW = 100_000n // the same close in the provider's answer after a 2-for-1 split
const SPLIT: SplitEvent = { date: '2026-12-15', numerator: 2, denominator: 1 }
const AS_RECORDED: NewPriceSplit = { ticker: 'AAA', effectiveOn: '2026-12-15', numerator: 2, denominator: 1 }
const bar = (date: string, close = NEW): OHLCBar => ({ date, open: close, high: close, low: close, close })

// Stores a close of OLD for AAA on every trading day of [from, to] and builds a recorder over a provider that answers
// with a bar of NEW for every trading day asked for.
async function setup(opts: { from?: string; to?: string; today?: string } = {}) {
  const f = makeFakes()
  const { from = '2026-12-01', to = '2026-12-15', today = '2026-12-16' } = opts
  for (let d = from; d <= to; d = day(d)) {
    if (isTradingDay(d)) await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'AAA', tradeDate: d, close: OLD }])
  }
  const calls: [string, string, string][] = []
  // `closes`: the days whose refreshed close is not NEW; `missing`: days the answer leaves out; `extra`: bars answered
  // whatever the days asked for
  const provider = { fail: false, closes: {} as Record<string, bigint>, missing: new Set<string>(), extra: [] as OHLCBar[] }
  const fetchBars = async (ticker: string, first: string, last: string) => {
    calls.push([ticker, first, last])
    if (provider.fail) throw new Error('provider down')
    const bars: OHLCBar[] = []
    for (let d = first; d <= last; d = day(d)) if (isTradingDay(d) && !provider.missing.has(d)) bars.push(bar(d, provider.closes[d] ?? NEW))
    return { bars: [...bars, ...provider.extra], splits: [] }
  }
  // every write the recorder asked for: the split day, the number of bars and the reference price handed in
  const written: { day: string; bars: number; ref: unknown }[] = []
  const write = f.repos.priceSplitRepo.record
  f.repos.priceSplitRepo.record = async (split, bars, ref) => { written.push({ day: split.effectiveOn, bars: bars.length, ref }); return write(split, bars, ref) }
  const told: [NewPriceSplit, boolean][] = []
  const record = makeSplitRecorder({
    fetchBars, repos: f.repos, today: () => today,
    onRecorded: async (split, replacedOwner) => { told.push([split, replacedOwner]) },
  })
  const closes = async () => Object.fromEntries((await f.repos.priceHistoryRepo.listForTicker('AAA')).map((r) => [r.tradeDate, r.close]))
  return { f, calls, provider, fetchBars, written, told, record, closes, today }
}

// The recorder logs what it could not do and warns about a refresh with holes; the lines are expected here and kept off
// the test output. `logged` counts the error lines, `warned` holds the warnings.
async function quietly<T>(run: () => Promise<T>): Promise<{ out: T; logged: number; warned: string[] }> {
  const error = spyOn(console, 'error').mockImplementation(() => {})
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const out = await run()
    return { out, logged: error.mock.calls.length, warned: warn.mock.calls.map((c) => c.join(' ')) }
  } finally { error.mockRestore(); warn.mockRestore() }
}

// The three ways no stored price is dated before a reported split (its `ticker`, dated `on`), each run through the recorder.
async function recordedWithoutFetch() {
  const cases = [
    { s: await setup(), ticker: 'ZZZ', on: '2026-12-15' }, // a ticker with no prices
    { s: await setup(), ticker: 'AAA', on: '2026-11-30' }, // a split before the oldest stored day
    { s: await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' }), ticker: 'AAA', on: '2026-12-15' }, // on the oldest stored day
  ]
  for (const c of cases) expect(await c.s.record(c.ticker, [{ ...SPLIT, date: c.on }])).toEqual({ recorded: 1, pending: 0 })
  return cases
}

describe('makeSplitRecorder', () => {
  it('records a new split with one refresh from the oldest stored day', async () => {
    const s = await setup()

    expect(await quietly(() => s.record('AAA', [SPLIT]))).toEqual({ out: { recorded: 1, pending: 0 }, logged: 0, warned: [] })

    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15']])
    expect(s.told).toEqual([[AS_RECORDED, false]])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    const closes = await s.closes()
    expect(Object.keys(closes)).toHaveLength(11)
    expect(Object.values(closes).every((c) => c === NEW)).toBe(true)
  })

  it('ignores a split already recorded as the provider\'s and a future split', async () => {
    const recorded = await setup()
    await recorded.f.repos.priceSplitRepo.record(AS_RECORDED, [], null)
    expect(await recorded.record('AAA', [SPLIT])).toEqual({ recorded: 0, pending: 0 })
    expect(recorded.calls).toEqual([])
    expect(recorded.written).toHaveLength(1) // the one of this test
    expect(recorded.told).toEqual([])

    const future = await setup()
    expect(await future.record('AAA', [{ ...SPLIT, date: '2026-12-17' }])).toEqual({ recorded: 0, pending: 0 })
    expect(future.calls).toEqual([])
    expect(future.written).toEqual([])
    expect(future.f.priceSplits).toEqual([])
    expect(await future.record('AAA', [])).toEqual({ recorded: 0, pending: 0 })
  })

  it('records without a fetch when no stored price is dated before the split', async () => {
    for (const { s, ticker, on } of await recordedWithoutFetch()) {
      expect(s.calls).toEqual([])
      expect(s.written).toEqual([{ day: on, bars: 0, ref: null }])
      expect(s.f.priceSplits).toMatchObject([{ ticker, effectiveOn: on, numerator: 2, denominator: 1, source: 'provider' }])
      expect(s.f.priceHistory.every((r) => r.close === OLD)).toBe(true)
    }
  })

  it('does not call onRecorded for a split recorded without a fetch', async () => {
    for (const { s } of await recordedWithoutFetch()) expect(s.told).toEqual([])
  })

  it('calls onRecorded(split, true) when a no-fetch record replaces an owner\'s split', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-15' }) // no stored price before the split day
    expect(await s.f.repos.priceSplitRepo.recordOwner({ ...AS_RECORDED, numerator: 3, denominator: 2 })).toBe(true)

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toEqual([])
    expect(s.told).toEqual([[AS_RECORDED, true]])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
  })

  it('rewrites the last-close reference price of the split day from the refreshed close of the day before', async () => {
    const s = await setup({ today: '2026-12-15' })
    s.provider.closes['2026-12-11'] = 99_000n // the trading day before Monday the 14th
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'AAA', tradeDate: '2026-12-14', price: 198_000n, source: 'last-close' })
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'AAA', tradeDate: '2026-12-11', price: 199_000n, source: 'last-close' })

    expect(await s.record('AAA', [{ ...SPLIT, date: '2026-12-14' }])).toEqual({ recorded: 1, pending: 0 })

    expect(s.written).toEqual([{ day: '2026-12-14', bars: 10, ref: { tradeDate: '2026-12-14', price: 99_000n } }])
    expect((await s.f.repos.ibRefPriceRepo.get('AAA', '2026-12-14'))?.price).toBe(99_000n)
    expect((await s.f.repos.ibRefPriceRepo.get('AAA', '2026-12-11'))?.price).toBe(199_000n)
  })

  it('warns once when the refresh does not cover a stored day before the split, and still records', async () => {
    const s = await setup()
    s.provider.missing = new Set(['2026-12-03', '2026-12-08', '2026-12-15']) // the last one is not before the split

    const done = await quietly(() => s.record('AAA', [SPLIT]))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.logged).toBe(0)
    expect(done.warned).toHaveLength(1)
    for (const part of ['AAA', '2026-12-15', '2 stored day']) expect(done.warned[0]).toContain(part)
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(s.told).toEqual([[AS_RECORDED, false]])
    const closes = await s.closes()
    expect([closes['2026-12-02'], closes['2026-12-03'], closes['2026-12-08'], closes['2026-12-09']]).toEqual([NEW, OLD, OLD, NEW])
  })

  it('a failed refresh records nothing and counts as pending', async () => {
    const s = await setup()
    s.provider.fail = true
    const before = await s.closes()

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(await s.closes()).toEqual(before)
    expect(s.told).toEqual([])

    // the next request that reports the split records it
    s.provider.fail = false
    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('a failed write counts as pending', async () => {
    const s = await setup()
    s.f.repos.priceSplitRepo.record = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(Object.values(await s.closes()).every((c) => c === OLD)).toBe(true)
    expect(s.told).toEqual([])
  })

  it('a failed read of what is stored counts every reported split as pending', async () => {
    const s = await setup()
    s.f.repos.priceHistoryRepo.oldestDate = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT, { ...SPLIT, date: '2026-12-10' }, { ...SPLIT, date: '2026-12-17' }]))

    expect(failed.out).toEqual({ recorded: 0, pending: 2 })
    expect(failed.logged).toBe(1)
    expect(s.calls).toEqual([])
  })

  it('a failed read of the stored days counts as pending', async () => {
    const s = await setup()
    s.f.repos.priceHistoryRepo.oldestDate = async () => '2026-12-01' // the first read succeeds; the refresh's own read fails
    s.f.repos.priceHistoryRepo.listForTicker = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.priceHistory.every((r) => r.close === OLD)).toBe(true)
    expect(s.told).toEqual([])
  })

  it('a throwing onRecorded does not undo the record', async () => {
    const s = await setup()
    const record = makeSplitRecorder({
      fetchBars: s.fetchBars, repos: s.f.repos, today: () => s.today,
      onRecorded: async () => { throw new Error('telegram down') },
    })

    const done = await quietly(() => record('AAA', [SPLIT]))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.logged).toBe(1)
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('two new splits are recorded oldest first', async () => {
    const s = await setup()

    expect(await s.record('AAA', [SPLIT, { date: '2026-12-03', numerator: 1, denominator: 4 }])).toEqual({ recorded: 2, pending: 0 })

    expect(s.written.map((w) => w.day)).toEqual(['2026-12-03', '2026-12-15'])
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-12-03', '2026-12-15'])
    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15'], ['AAA', '2026-12-01', '2026-12-15']])
    expect(s.f.priceSplits).toMatchObject([
      { effectiveOn: '2026-12-03', numerator: 1, denominator: 4, source: 'provider' },
      { effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'provider' },
    ])
  })

  it('a split that fails does not stop a later one', async () => {
    const s = await setup()
    const record = s.f.repos.priceSplitRepo.record
    s.f.repos.priceSplitRepo.record = async (split, bars, ref) => {
      if (split.effectiveOn === '2026-12-03') throw new Error('db down')
      return record(split, bars, ref)
    }

    const mixed = await quietly(() => s.record('AAA', [{ date: '2026-12-03', numerator: 1, denominator: 4 }, SPLIT]))

    expect(mixed.out).toEqual({ recorded: 1, pending: 1 })
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-15' }])
  })

  it('a split the owner entered is replaced by the provider\'s, and onRecorded is told', async () => {
    const s = await setup()
    expect(await s.f.repos.priceSplitRepo.recordOwner({ ...AS_RECORDED, numerator: 3, denominator: 2 })).toBe(true)

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15']])
    expect(s.told).toEqual([[AS_RECORDED, true]])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('a split another writer recorded first counts as neither recorded nor pending', async () => {
    const s = await setup()
    // the other writer's record lands between this recorder's read and its write
    const record = s.f.repos.priceSplitRepo.record
    s.f.repos.priceSplitRepo.record = async (split, bars, ref) => {
      await record(split, [], null)
      return record(split, bars, ref)
    }

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 0, pending: 0 })

    expect(s.told).toEqual([])
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('never stores a bar outside the refreshed days', async () => {
    const s = await setup()
    s.provider.extra = [bar('2026-12-16'), bar('2026-11-30')]

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    const days = Object.keys(await s.closes())
    expect(days.filter((d) => d < '2026-12-01' || d > '2026-12-15')).toEqual([])
  })

  it('writes the bars under the split\'s ticker', async () => {
    const s = await setup()

    expect(await s.record('aaa', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(new Set(s.f.priceHistory.map((r) => r.ticker))).toEqual(new Set(['AAA']))
    expect(s.f.priceHistory.every((r) => r.close === NEW)).toBe(true)
  })
})
