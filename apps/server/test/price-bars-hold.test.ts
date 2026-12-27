import { describe, expect, test } from 'bun:test'
import { MarketDataError } from '@st/market-data'
import type { IntradayBar } from '@st/market-data/intraday'
import { collectBars } from '../src/market/price-bars'
import { candle, startOf } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'
import { quietly } from './split-recorder-fixture'

const WHOLE = 200_000n // a close in the terms the stored candles are in
const HALF = 100_000n // the same close in the terms the provider changed to on 2026-12-11, with no split reported
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const answer = (dates: string[], close: bigint) => dates.map((d) => at(d, 0, close))
const day = (date: string, n: number, close: bigint = WHOLE) => Array.from({ length: n }, (_, i) => at(date, i, close))
// three candles a day: a change of terms needs MIN_DIFFERED (3) moved candles, one or two are revisions
const answer3 = (dates: string[], close: bigint) => dates.flatMap((d) => [0, 1, 2].map((i) => at(d, i, close)))

type T = ReturnType<typeof setup>
// the clock of the run: after the close of that day, New York
const on = (t: T, date: string) => { t.clock.today = date; t.clock.now = new Date(`${date}T21:30:00Z`) }
const held = async (t: T) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held

describe('collectBars, a ticker held for terms that changed (the reviewer\'s sequence)', () => {
  test('a 5-day answer that no longer overlaps never ends the hold; a split the provider reports does, once, and every candle is in one set of terms', async () => {
    const t = setup()
    t.seed(answer3(['2026-12-08', '2026-12-09', '2026-12-10'], WHOLE))

    // X to X+3: the answer overlaps the stored candles and disagrees
    on(t, '2026-12-14')
    t.intraday.bars = answer3(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14'], HALF)
    expect(await t.collect()).toBe('terms-changed')
    expect(await held(t)).toBe(true)
    expect(t.closes()).toEqual(Array(9).fill(WHOLE))

    // X+4: the 5-day answer starts after the newest stored candle: nothing to compare, nothing is stored, the hold stays
    on(t, '2026-12-18')
    t.intraday.bars = answer3(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'], HALF)
    expect(await t.collect()).toBe('terms-changed')
    expect(await held(t)).toBe(true)
    expect(t.stored()).toHaveLength(9)

    // the 60-day answer overlaps the old candles and disagrees
    t.intraday.bars = answer3(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-17', '2026-12-18'], HALF)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await held(t)).toBe(true)
    expect(t.stored()).toHaveLength(9)

    // the provider reports the split: it is recorded, the stored candles are adjusted, the overlap agrees, the hold ends and the answer is stored
    t.intraday.splits = [{ date: '2026-12-11', numerator: 2, denominator: 1 }]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await held(t)).toBe(false)
    expect([...new Set(t.stored().map((r) => r.tradeDate))]).toEqual(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-17', '2026-12-18'])
    expect(new Set(t.closes())).toEqual(new Set([HALF]))
  })

  test('the hold is in the repository, not in the collector: a second collector over the same repository still holds', async () => {
    const t = setup()
    t.seed(answer3(['2026-12-14'], WHOLE))
    t.intraday.bars = answer3(['2026-12-14'], HALF)
    expect(await t.collect()).toBe('terms-changed')
    // a new CollectDeps, as after a restart: the answer no longer overlaps and the ticker is still held
    on(t, '2026-12-23')
    t.intraday.bars = answer(['2026-12-21', '2026-12-22', '2026-12-23'], HALF)
    expect((await quietly(() => collectBars(TICKER, '30m', '5d', { ...t.deps }))).out).toBe('terms-changed')
    expect(t.closes()).toEqual([WHOLE, WHOLE, WHOLE])
  })
})

describe('collectBars, a hold and nothing stored', () => {
  test('a ticker held with no stored candle of either size is released by the call, which stores its answer (the rule is unchanged)', async () => {
    const t = setup()
    await t.f.priceBarRepo.tickers.hold(TICKER)
    t.intraday.bars = [...day('2026-12-14', 13), ...day('2026-12-15', 13), ...day('2026-12-16', 3)]
    expect(await t.collect()).toBe('stored')
    expect(await held(t)).toBe(false)
    expect(t.stored()).toHaveLength(29)
    expect(t.daily.calls).toEqual([])
  })

  test('a candle of the other size keeps the hold: nothing is released for a 30-minute answer while 1-hour candles are stored', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE)], '1h')
    await t.f.priceBarRepo.tickers.hold(TICKER)
    t.intraday.bars = [...day('2026-12-14', 13), ...day('2026-12-15', 13)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await held(t)).toBe(true)
    expect(t.stored()).toEqual([])
  })

  test('a call that read the hold and finds the ticker restarted meanwhile answers terms-changed, stores nothing and leaves it not held', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE), at('2026-12-14', 12, WHOLE)])
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 2, differed: 2, factorPpm: 500_000, through: null })
    t.intraday.meanwhile = async () => { expect(await t.f.priceBarRepo.restart(TICKER, '2026-12-16')).toBe('restarted') }
    t.intraday.bars = [...day('2026-12-14', 13), ...day('2026-12-15', 13)]
    expect(await t.collect()).toBe('terms-changed')
    expect(t.stored()).toEqual([])
    expect(await held(t)).toBe(false)
    expect(t.daily.calls).toEqual([])
  })
})

describe('collectBars, guard 3 for a held ticker', () => {
  const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
  const SPLIT = { date: '2026-10-20', numerator: 2, denominator: 1 }
  // held on the days before 2026-09-08, whose stored candles are 70 trading days old
  async function heldOld() {
    const t = setup()
    t.seed(OLD.flatMap((d) => day(d, 13)))
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 65, differed: 65, factorPpm: 500_000, through: '2026-09-08' })
    t.intraday.bars = ['2026-12-14', '2026-12-15'].flatMap((d) => day(d, 13, 100_000n))
    return t
  }

  test('the split its daily answer reports is recorded and the stored candles adjusted once; the ticker stays held and nothing is stored', async () => {
    const t = await heldOld()
    t.daily.splits = [SPLIT]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(t.recorder.calls.filter((c) => c.length > 0)).toEqual([[SPLIT]])
    expect(new Set(t.closes())).toEqual(new Set([100_000n]))
    expect(t.stored()).toHaveLength(65)
    expect(await held(t)).toBe(true)
  })

  test('a split the recorder leaves pending: split-pending, still held; a daily request that fails: failed, still held', async () => {
    const pending = await heldOld()
    pending.daily.splits = [SPLIT]
    pending.recorder.mode = 'pending'
    expect(await pending.collect('30m', '60d')).toBe('split-pending')
    expect(await held(pending)).toBe(true)
    expect(pending.closes()).toEqual(Array(65).fill(WHOLE))

    const failing = await heldOld()
    failing.daily.fail = new MarketDataError('http', 'HTTP 500')
    expect((await quietly(() => failing.collect('30m', '60d'))).out).toBe('failed')
    expect(await held(failing)).toBe(true)
    expect(failing.stored()).toHaveLength(65)
  })
})

describe('collectBars, a 5-day answer is never appended beside candles it cannot be compared with', () => {
  // today is Wednesday 2026-12-16; the newest stored candle is of Friday 12-04, 8 trading days back
  const OLD = '2026-12-04'

  test('an un-held ticker whose newest candle is 8 trading days old: the 5-day answer is a gap and stores nothing; the 60-day answer that overlaps and agrees is stored', async () => {
    const t = setup()
    t.seed([at(OLD, 0, WHOLE)])
    t.intraday.bars = answer(['2026-12-14', '2026-12-15', '2026-12-16'], WHOLE)
    expect(await t.collect()).toBe('gap')
    expect(t.closes()).toEqual([WHOLE])
    expect(await held(t)).not.toBe(true)

    t.intraday.bars = answer([OLD, '2026-12-14', '2026-12-15', '2026-12-16'], WHOLE)
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(t.stored().map((r) => r.tradeDate)).toEqual([OLD, '2026-12-14', '2026-12-15', '2026-12-16'])
  })

  test('the 60-day and 730-day answers with no overlap are stored: a ticker back after months (guard 3 asked for the splits of the gap)', async () => {
    const t = setup()
    t.seed([at('2026-06-01', 0, WHOLE)])
    t.intraday.bars = answer(['2026-12-14', '2026-12-15'], WHOLE)
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(t.daily.calls).toHaveLength(1)
    expect(t.stored()).toHaveLength(3)
    const hourly = setup()
    hourly.seed([at('2026-06-01', 0, WHOLE)], '1h')
    hourly.intraday.bars = answer(['2026-12-14'], WHOLE)
    expect(await hourly.collect('1h', '730d')).toBe('stored')
  })

  test('a 5-day answer that overlaps yesterday is stored, and so is one that overlaps only today\'s candles', async () => {
    const t = setup()
    t.seed([at('2026-12-15', 0, WHOLE)])
    t.intraday.bars = answer(['2026-12-15', '2026-12-16'], WHOLE)
    expect(await t.collect()).toBe('stored')
    expect(t.stored()).toHaveLength(2)

    const today = setup()
    today.seed([at('2026-12-16', 0, WHOLE)])
    today.intraday.bars = answer(['2026-12-16'], WHOLE)
    expect(await today.collect()).toBe('stored')
  })

  test('an answer with nothing finished to store is stored, with nothing written: a suspended ticker is not a gap', async () => {
    const t = setup()
    t.seed([at(OLD, 0, WHOLE)])
    t.intraday.bars = []
    expect(await t.collect()).toBe('stored')
    expect(t.closes()).toEqual([WHOLE])
    // a candle that is not over by the clock is not finished either
    t.clock.now = new Date('2026-12-16T14:45:00Z')
    t.intraday.bars = [at('2026-12-16', 0, WHOLE)]
    expect(await t.collect()).toBe('stored')
    expect(t.closes()).toEqual([WHOLE])
  })

  test('the gap is judged after the splits of the answer: a split the answer reports is recorded first, then the answer is a gap', async () => {
    const t = setup()
    t.seed([at(OLD, 0, WHOLE)])
    t.intraday.bars = answer(['2026-12-14', '2026-12-15'], HALF)
    t.intraday.splits = [{ date: '2026-12-11', numerator: 2, denominator: 1 }]
    expect(await t.collect()).toBe('gap')
    expect(t.recorder.calls.filter((c) => c.length > 0)).toHaveLength(1)
    expect(t.closes()).toEqual([HALF]) // the record adjusted the stored candle; the answer's candles are not appended
    expect(startOf(OLD, 0)).toBe(t.stored()[0]!.startAt)
  })
})
