import { describe, expect, test } from 'bun:test'
import { MarketDataError } from '@st/market-data'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle, startOf } from './price-bar-fixture'
import { SPLIT_DAY, TICKER, TODAY, TWO_FOR_ONE, setup } from './price-bars-collect-fixture'
import { quietly } from './split-recorder-fixture'

const WHOLE = 200_000n // a close in pre-split terms
const HALF = 100_000n // the same close after a 2-for-1 split
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })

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

  test('an answer with no split goes to the recorder with an empty list', async () => {
    const t = setup()
    t.intraday.bars = [at(TODAY, 0, WHOLE)]
    expect(await t.collect()).toBe('stored')
    expect(t.recorder.calls).toEqual([[]])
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

  test('a split the recorder cannot record stops the run before the intraday request', async () => {
    const t = setup()
    t.seed([at(OLD_DAY, 0, WHOLE)])
    t.daily.splits = [{ date: SPLIT_40_DAYS_AGO, numerator: 2, denominator: 1 }]
    t.recorder.mode = 'pending'
    t.intraday.bars = [at(TODAY, 0, HALF)]
    expect(await t.collect()).toBe('split-pending')
    expect(t.intraday.calls).toEqual([])
    expect(t.closes()).toEqual([WHOLE])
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

  test('a daily answer with no split goes to the recorder with an empty list and the run goes on', async () => {
    const t = setup()
    t.seed([at(OLD_DAY, 0, WHOLE)])
    t.intraday.bars = [at(TODAY, 0, WHOLE)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(t.events).toEqual(['daily', 'record', 'fetch', 'record', 'store'])
  })

  test('no daily request for a ticker with nothing stored, or whose newest candle the range reaches', async () => {
    const empty = setup()
    empty.intraday.bars = [at(TODAY, 0, WHOLE)]
    expect(await empty.collect()).toBe('stored')
    expect(empty.daily.calls).toEqual([])

    // today is a Wednesday: the range starts five trading days back, on Wednesday 12-09, one day before the answer's own window
    const recent = setup()
    recent.seed([at('2026-12-10', 0, WHOLE)])
    recent.intraday.bars = [at('2026-12-10', 0, WHOLE), at(TODAY, 0, WHOLE)]
    expect(await recent.collect()).toBe('stored')
    expect(recent.daily.calls).toEqual([])
  })

  test('the asking begins with the first day the range leaves out, from a trading day and from a weekend day', async () => {
    const wed = setup()
    wed.seed([at('2026-12-08', 0, WHOLE)])
    wed.intraday.bars = [at(TODAY, 0, WHOLE)]
    await wed.collect()
    expect(wed.daily.calls).toEqual([[TICKER, '2026-12-08', TODAY]])
    const wedInside = setup()
    wedInside.seed([at('2026-12-09', 0, WHOLE)])
    await wedInside.collect()
    expect(wedInside.daily.calls).toEqual([])

    // Saturday 12-19: six trading days back, 12-18, 17, 16, 15, 14 and 11, one more than the five of the answer
    const satOutside = setup({ today: '2026-12-19', now: new Date('2026-12-19T15:00:00Z') })
    satOutside.seed([at('2026-12-10', 0, WHOLE)])
    satOutside.intraday.bars = []
    await satOutside.collect()
    expect(satOutside.daily.calls).toEqual([[TICKER, '2026-12-10', '2026-12-19']])
    const satInside = setup({ today: '2026-12-19', now: new Date('2026-12-19T15:00:00Z') })
    satInside.seed([at('2026-12-11', 0, WHOLE)])
    await satInside.collect()
    expect(satInside.daily.calls).toEqual([])
  })

  test('the 60-day and 730-day ranges are taken as that many calendar days back (the provider\'s are trading days, so guard 3 only asks more often)', async () => {
    const sixty = setup()
    sixty.seed([at('2026-10-18', 0, WHOLE)]) // 59 days back: inside
    sixty.intraday.bars = [at(TODAY, 0, WHOLE)]
    await sixty.collect('30m', '60d')
    expect(sixty.daily.calls).toEqual([])
    const stale = setup()
    stale.seed([at('2026-10-16', 0, WHOLE)]) // 61 days back: outside
    stale.intraday.bars = [at(TODAY, 0, WHOLE)]
    await stale.collect('30m', '60d')
    expect(stale.daily.calls).toEqual([[TICKER, '2026-10-16', TODAY]])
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

  test('the other way, 10.0000 that comes back as 20.0000, is the same', async () => {
    const t = setup()
    // three candles, not one: fewer than MIN_DIFFERED moved candles are revisions
    t.seed([at('2026-12-14', 0, HALF), at('2026-12-14', 1, HALF), at('2026-12-14', 2, HALF)])
    t.intraday.bars = [at('2026-12-14', 0, WHOLE), at('2026-12-14', 1, WHOLE), at('2026-12-14', 2, WHOLE), at(TODAY, 0, WHOLE)]
    expect(await t.collect()).toBe('terms-changed')
    expect(t.closes()).toEqual([HALF, HALF, HALF])
  })

  test('a difference of 2% stores normally, and the stored past candle is not written over', async () => {
    const t = setup()
    t.seed([at(SPLIT_DAY, 0, HALF)])
    t.intraday.bars = [at(SPLIT_DAY, 0, 102_000n), at(SPLIT_DAY, 1, 102_000n), at(TODAY, 0, 102_000n)]
    expect(await t.collect()).toBe('stored')
    expect(t.closes()).toEqual([HALF, 102_000n, 102_000n])
  })

  test('a candle of today that differs by 2x is not judged: today is written again by every run', async () => {
    const t = setup()
    t.seed([at(TODAY, 0, HALF)])
    t.intraday.bars = [at(TODAY, 0, WHOLE)]
    expect(await t.collect()).toBe('stored')
    expect(t.closes()).toEqual([WHOLE])
  })

  test('a fetched candle with no stored counterpart is not judged', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE)])
    t.intraday.bars = [at('2026-12-14', 0, WHOLE), at('2026-12-14', 1, 1_000n), at(TODAY, 0, WHOLE)]
    expect(await t.collect()).toBe('stored')
  })

  test('a split the answer reports is recorded first, so that the stored candle it comes back against is adjusted', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE)])
    t.intraday.bars = [at('2026-12-14', 0, HALF), at(TODAY, 0, HALF)]
    t.intraday.splits = [TWO_FOR_ONE]
    expect(await t.collect()).toBe('stored')
    expect(t.closes()).toEqual([HALF, HALF])
  })

  test('an answer in other terms with a split that is not recorded is not judged apart: the recorder stops it first', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE)])
    t.intraday.bars = [at('2026-12-14', 0, HALF)]
    t.intraday.splits = [TWO_FOR_ONE]
    t.recorder.mode = 'pending'
    expect(await t.collect()).toBe('split-pending')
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
