import { describe, expect, test } from 'bun:test'
import { MarketDataError } from '@st/market-data'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle, startOf } from './price-bar-fixture'
import { SPLIT_DAY, TICKER, TODAY, TWO_FOR_ONE, setup } from './price-bars-collect-fixture'
import { quietly } from './split-recorder-fixture'

const WHOLE = 200_000n // a close in pre-split terms
const HALF = 100_000n // the same close after a 2-for-1 split
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })

// A split pending for the ticker, though the answer reports none: the recorder says so on the empty list.
function pendingFor(t: ReturnType<typeof setup>) {
  const asked: [string, number][] = []
  t.deps.recordSplits = async (ticker, reported) => { asked.push([ticker, reported.length]); return { recorded: 0, pending: 1 } }
  return asked
}

describe('collectBars, guard 1: the splits of the answer are recorded before its candles are stored', () => {
  test('a split the answer reports is recorded first, the stored candles are adjusted by the record and the answer is stored as it is', async () => {
    const t = setup()
    t.seed([at('2026-12-10', 0, WHOLE), at('2026-12-14', 0, WHOLE), at('2026-12-14', 1, WHOLE)])
    t.intraday.bars = [at('2026-12-14', 0, HALF), at('2026-12-14', 2, HALF), at(SPLIT_DAY, 0, HALF), at(TODAY, 0, HALF)]
    t.intraday.splits = [TWO_FOR_ONE]
    expect(await t.collect()).toBe('stored')
    expect(t.recorder.calls).toEqual([[TWO_FOR_ONE]])
    expect(t.events.filter((e) => e !== 'fetch')).toEqual(['record', 'store'])
    // every candle before the split day is in post-split terms once: the two stored ones were halved by the record, not again by the answer
    expect(t.stored().map((r) => [r.tradeDate, r.startAt, r.close])).toEqual([
      ['2026-12-10', startOf('2026-12-10', 0), HALF],
      ['2026-12-14', startOf('2026-12-14', 0), HALF],
      ['2026-12-14', startOf('2026-12-14', 1), HALF],
      ['2026-12-14', startOf('2026-12-14', 2), HALF],
      [SPLIT_DAY, startOf(SPLIT_DAY, 0), HALF],
      [TODAY, startOf(TODAY, 0), HALF],
    ])
    expect(t.stored().map((r) => r.volume)).toEqual([2_000n, 2_000n, 2_000n, 1_000n, 1_000n, 1_000n])
  })

  test('the recorder is pending: nothing is stored and the stored candles are as they were', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE)])
    t.intraday.bars = [at('2026-12-14', 0, HALF), at(TODAY, 0, HALF)]
    t.intraday.splits = [TWO_FOR_ONE]
    t.recorder.mode = 'pending'
    expect(await t.collect()).toBe('split-pending')
    expect(t.events).toEqual(['fetch', 'record'])
    expect(t.closes()).toEqual([WHOLE])
    // the next run, with the recorder back, stores
    t.recorder.mode = 'record'
    expect(await t.collect()).toBe('stored')
    expect(t.stored().map((r) => [r.tradeDate, r.close])).toEqual([['2026-12-14', HALF], [TODAY, HALF]])
  })

  test('a split of the ticker pending from before holds an answer that reports none', async () => {
    const t = setup()
    const asked = pendingFor(t)
    t.intraday.bars = [at(TODAY, 0, WHOLE)]
    expect(await t.collect()).toBe('split-pending')
    expect(asked).toEqual([[TICKER, 0]])
    expect(t.stored()).toEqual([])
  })
})

describe('collectBars, guard 2: a split recorded between the fetch and the store', () => {
  test('nothing is stored; the next call stores in one set of terms', async () => {
    const t = setup()
    t.seed([at('2026-12-10', 0, WHOLE), at('2026-12-14', 0, WHOLE)])
    // another price request records the split while this request is out; its answer is not for the collector
    t.intraday.meanwhile = async () => { await t.f.priceSplitRepo.record({ ticker: TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 }, []) }
    t.intraday.bars = [at('2026-12-14', 0, HALF), at('2026-12-14', 1, HALF), at(TODAY, 0, HALF)]
    expect(await t.collect()).toBe('splits-changed')
    // the record adjusted what was stored; the answer's candles are not there
    expect(t.stored().map((r) => [r.tradeDate, r.close])).toEqual([['2026-12-10', HALF], ['2026-12-14', HALF]])
    expect(await t.collect()).toBe('stored')
    expect(t.stored().map((r) => [r.tradeDate, r.startAt, r.close])).toEqual([
      ['2026-12-10', startOf('2026-12-10', 0), HALF],
      ['2026-12-14', startOf('2026-12-14', 0), HALF],
      ['2026-12-14', startOf('2026-12-14', 1), HALF],
      [TODAY, startOf(TODAY, 0), HALF],
    ])
  })
})

describe('collectBars, guard 3: a ticker that comes back after months', () => {
  const OLD_DAY = '2026-09-17' // 90 days before today
  const SPLIT_40_DAYS_AGO = '2026-11-06'

  test('the daily request reports the split the 5-day answer cannot list; it is recorded, then the answer is stored', async () => {
    const t = setup()
    t.seed([at('2026-09-16', 0, WHOLE), at(OLD_DAY, 0, WHOLE)])
    t.daily.splits = [{ date: SPLIT_40_DAYS_AGO, numerator: 2, denominator: 1 }]
    t.intraday.bars = [at('2026-12-14', 0, HALF), at(SPLIT_DAY, 0, HALF), at(TODAY, 0, HALF)]
    // a ticker back after 90 days asks for 60 days: a 5-day answer beside candles it cannot be compared with is a gap
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(t.daily.calls).toEqual([[TICKER, OLD_DAY, TODAY]])
    expect(t.events).toEqual(['daily', 'record', 'fetch', 'record', 'store'])
    expect(t.recorder.calls).toEqual([[{ date: SPLIT_40_DAYS_AGO, numerator: 2, denominator: 1 }], []])
    expect(t.stored().map((r) => [r.tradeDate, r.close])).toEqual([
      ['2026-09-16', HALF], [OLD_DAY, HALF], ['2026-12-14', HALF], [SPLIT_DAY, HALF], [TODAY, HALF],
    ])
  })

  test('a split the recorder cannot record, or one pending from before that the daily answer does not report, stops the run before the intraday request', async () => {
    for (const reports of [true, false]) {
      const t = setup()
      t.seed([at(OLD_DAY, 0, WHOLE)])
      if (reports) t.daily.splits = [{ date: SPLIT_40_DAYS_AGO, numerator: 2, denominator: 1 }]
      t.recorder.mode = 'pending'
      const asked = reports ? null : pendingFor(t)
      t.intraday.bars = [at(TODAY, 0, HALF)]
      expect(await t.collect('30m', '60d'), reports ? 'reported' : 'pending from before').toBe('split-pending')
      if (asked) expect(asked, reports ? 'reported' : 'pending from before').toEqual([[TICKER, 0]])
      expect(t.intraday.calls, reports ? 'reported' : 'pending from before').toEqual([])
      expect(t.closes(), reports ? 'reported' : 'pending from before').toEqual([WHOLE])
    }
  })

  test('a daily request that throws answers failed, and a no-data answer to it is failed too: nothing is requested or stored after it', async () => {
    for (const error of [new MarketDataError('http', 'HTTP 500'), new MarketDataError('no-data')]) {
      const t = setup()
      t.seed([at(OLD_DAY, 0, WHOLE)])
      t.daily.fail = error
      t.intraday.bars = [at(TODAY, 0, HALF)]
      expect((await quietly(() => t.collect())).out).toBe('failed')
      expect(t.intraday.calls).toEqual([])
      expect(t.closes()).toEqual([WHOLE])
    }
  })

  // today is Wednesday 12-16, whose 5-day range starts five trading days back, on 12-09; from Saturday 12-19 it starts six back, on 12-11
  test.each([
    { why: 'nothing is stored', today: TODAY, newest: null, range: '5d' as const, asks: false },
    { why: 'from a Wednesday, the newest candle is before the range', today: TODAY, newest: '2026-12-08', range: '5d' as const, asks: true },
    { why: 'from a Wednesday, the range reaches it', today: TODAY, newest: '2026-12-09', range: '5d' as const, asks: false },
    { why: 'from a Saturday, the newest candle is before the range', today: '2026-12-19', newest: '2026-12-10', range: '5d' as const, asks: true },
    { why: 'from a Saturday, the range reaches it', today: '2026-12-19', newest: '2026-12-11', range: '5d' as const, asks: false },
    // 60 and 730 are taken as calendar days (the provider's are trading days, so guard 3 only asks more often)
    { why: '59 calendar days back, a 60-day range', today: TODAY, newest: '2026-10-18', range: '60d' as const, asks: false },
    { why: '61 calendar days back, a 60-day range', today: TODAY, newest: '2026-10-16', range: '60d' as const, asks: true },
  ])('the daily prices are asked from the newest candle only when the range leaves it out: $why', async ({ today, newest, range, asks }) => {
    const t = setup({ today, now: new Date(`${today}T21:30:00Z`) })
    if (newest !== null) t.seed([at(newest, 0, WHOLE)])
    expect(await t.collect('30m', range)).toBe('stored')
    expect(t.daily.calls).toEqual(asks ? [[TICKER, newest!, today]] : [])
  })
})

describe('collectBars, guard 4: a stored candle that comes back in other terms', () => {
  test('a candle of the previous day at 10.0000 that comes back as 5.0000 with no split in the answer: nothing is stored', async () => {
    const t = setup()
    // three candles, not one: fewer than MIN_DIFFERED moved candles are revisions
    t.seed([at(SPLIT_DAY, 0, HALF), at(SPLIT_DAY, 1, HALF), at(SPLIT_DAY, 2, HALF)]) // the previous trading day of 12-16
    t.intraday.bars = [at(SPLIT_DAY, 0, HALF / 2n), at(SPLIT_DAY, 1, HALF / 2n), at(SPLIT_DAY, 2, HALF / 2n), at(TODAY, 0, HALF / 2n)]
    expect(await t.collect()).toBe('terms-changed')
    expect(t.closes()).toEqual([HALF, HALF, HALF])
    expect(t.events).toEqual(['fetch', 'record'])
  })

  test('a fetched candle with no stored counterpart is not judged', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE)])
    t.intraday.bars = [at('2026-12-14', 0, WHOLE), at('2026-12-14', 1, 1_000n), at(TODAY, 0, WHOLE)]
    expect(await t.collect()).toBe('stored')
  })
})

describe('collectBars, a backfill during which the recorder records a split', () => {
  test('60 days: every candle of the answer is stored, and every stored one is, in one set of terms', async () => {
    const t = setup()
    t.seed([at('2026-12-01', 0, WHOLE), at('2026-12-10', 0, WHOLE)])
    t.intraday.bars = [
      at('2026-11-20', 0, HALF), at('2026-12-01', 0, HALF), at('2026-12-10', 0, HALF), at('2026-12-14', 0, HALF), at(SPLIT_DAY, 0, HALF), at(TODAY, 0, HALF),
    ]
    t.intraday.splits = [TWO_FOR_ONE]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(t.intraday.calls).toEqual([[TICKER, '30m', '60d']])
    expect(t.stored().map((r) => [r.tradeDate, r.close])).toEqual([
      ['2026-11-20', HALF], ['2026-12-01', HALF], ['2026-12-10', HALF], ['2026-12-14', HALF], [SPLIT_DAY, HALF], [TODAY, HALF],
    ])
  })

  test('730 days of 1-hour candles go through the same guards', async () => {
    const t = setup()
    t.seed([at('2026-12-01', 0, WHOLE)], '1h')
    t.intraday.bars = [at('2025-06-02', 0, HALF), at('2026-12-01', 0, HALF), at(TODAY, 0, HALF)]
    t.intraday.splits = [TWO_FOR_ONE]
    expect(await t.collect('1h', '730d')).toBe('stored')
    expect(t.closes('1h')).toEqual([HALF, HALF, HALF])
    expect(t.stored('30m')).toEqual([])
    const stale = setup()
    // three candles, not one: fewer than MIN_DIFFERED moved candles are revisions
    stale.seed([at('2026-12-14', 0, HALF), at('2026-12-14', 1, HALF), at('2026-12-14', 2, HALF)], '1h')
    stale.intraday.bars = [at('2026-12-14', 0, WHOLE), at('2026-12-14', 1, WHOLE), at('2026-12-14', 2, WHOLE)]
    expect(await stale.collect('1h', '730d')).toBe('terms-changed')
  })
})
