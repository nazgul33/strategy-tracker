import { describe, expect, test } from 'bun:test'
import { MarketDataError } from '@st/market-data'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'
import { quietly } from './split-recorder-fixture'

const WHOLE = 200_000n // a close in the terms the stored candles are in
const HALF = 100_000n // the same close after a 2-for-1 split
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const day = (date: string, n: number, close: bigint) => Array.from({ length: n }, (_, i) => at(date, i, close))
// today is 2026-12-16; the stored candles end 70 trading days before it
const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
const RECENT = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']
const FIVE_DAYS: [string, string, string] = [TICKER, '2026-09-01', '2026-12-16']
const SPLIT = { date: '2026-10-20', numerator: 2, denominator: 1 }
const FIGURES = { compared: 20, differed: 20, factorPpm: 500_000 }
const EVIDENCE = { ...FIGURES, through: null }
const bars = (dates: string[], close: bigint) => dates.map((date) => ({ date, close }))
// each stored day: a first candle at another price and the last regular candle, whose close is the day's
const oldCandles = () => OLD.flatMap((d) => [at(d, 0, 150_000n), at(d, 12, WHOLE)])
const recent = (close: bigint) => RECENT.flatMap((d) => day(d, 13, close))

// a held ticker with stored candles 70 trading days old and a 5-day answer in the given terms
async function heldOld(answer: bigint = HALF) {
  const t = setup()
  t.seed(oldCandles())
  await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
  t.intraday.bars = recent(answer)
  return t
}
type T = Awaited<ReturnType<typeof heldOld>>
const holdOf = async (t: T) => (await t.f.priceBarRepo.status()).find((r) => r.ticker === TICKER)?.hold
const isHeld = async (t: T) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held

describe('collectBars, a held ticker whose answer overlaps nothing stored is judged by the daily prices', () => {
  test('a 5-day answer never ends the hold, whatever the daily prices say: terms-changed, nothing judged, only guard 3\'s own daily request (from the newest stored day)', async () => {
    const t = await heldOld()
    await t.f.priceSplitRepo.record({ ticker: TICKER, effectiveOn: SPLIT.date, numerator: 2, denominator: 1 }, [], null)
    t.daily.bars = [...bars(OLD, HALF), ...bars(RECENT, HALF)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.daily.calls).toEqual([[TICKER, '2026-09-08', '2026-12-16']])
    expect(t.stored()).toHaveLength(10)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept, 5-day answer compares no candle')
  })

  test('the same with a 60-day answer: stored, released, one daily request', async () => {
    const t = await heldOld()
    await t.f.priceSplitRepo.record({ ticker: TICKER, effectiveOn: SPLIT.date, numerator: 2, denominator: 1 }, [], null)
    t.daily.bars = [...bars(OLD, HALF), ...bars(RECENT, HALF)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect(await holdOf(t)).toBeNull()
    expect(t.daily.calls).toEqual([FIVE_DAYS])
    expect(t.stored()).toHaveLength(10 + 65)
    expect(t.stored().filter((r) => r.tradeDate === '2026-09-08').map((r) => r.close)).toEqual([75_000n, HALF])
  })

  test('the daily answer reports the split and the recorder records it: the 5-day call records it and stays held, the 60-day call releases and stores', async () => {
    const t = await heldOld()
    t.daily.splits = [SPLIT]
    t.daily.bars = [...bars(OLD, HALF), ...bars(RECENT, HALF)]
    expect(await t.collect()).toBe('terms-changed')
    expect(t.recorder.calls).toEqual([[SPLIT]])
    expect(await isHeld(t)).toBe(true)
    expect(t.daily.calls).toEqual([[TICKER, '2026-09-08', '2026-12-16']])
    expect(t.stored().filter((r) => r.tradeDate === '2026-09-08').map((r) => r.close)).toEqual([75_000n, HALF])

    t.daily.calls.length = 0
    t.recorder.calls.length = 0
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect(t.daily.calls).toEqual([FIVE_DAYS])
    expect(t.recorder.calls).toEqual([[SPLIT]])
    expect(t.stored()).toHaveLength(10 + 65)
  })

  test('the daily bars disagree with the stored closes (the split was never reported): terms-changed, still held, the evidence untouched', async () => {
    const t = await heldOld()
    t.daily.bars = [...bars(OLD, HALF), ...bars(RECENT, HALF)]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await holdOf(t)).toMatchObject(FIGURES)
    expect(t.stored()).toHaveLength(10)
    expect(t.daily.calls).toEqual([FIVE_DAYS])
    // and again at the next run: the daily bars decide each time
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(t.daily.calls).toHaveLength(2)
  })

  test('the daily bars agree with the stored closes but the answer\'s own candles are at half the daily closes: the provider\'s two kinds of prices differ, still held', async () => {
    const t = await heldOld(HALF)
    t.daily.bars = [...bars(OLD, WHOLE), ...bars(RECENT, WHOLE)]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(await holdOf(t)).toMatchObject(FIGURES)
    expect(t.stored()).toHaveLength(10)
  })

  test('only the last regular candle of an answer\'s day is compared with the daily close, and only a day before today', async () => {
    const t = await heldOld(WHOLE)
    t.daily.bars = [...bars(OLD, WHOLE), ...bars(RECENT, WHOLE)]
    // the first candle of a day and every candle of today may be in any terms; the last regular candle of each earlier day is what counts
    t.intraday.bars = [...recent(WHOLE).map((b) => (b.startAt === candle(b.tradeDate, 0).startAt ? { ...b, close: HALF } : b)), ...day('2026-12-16', 2, HALF)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
  })

  test('a daily answer with no bar for any stored date is no evidence: terms-changed', async () => {
    const t = await heldOld(WHOLE)
    t.daily.bars = bars(RECENT, WHOLE)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
  })

  test('a daily request that throws answers failed and the ticker stays held', async () => {
    const t = await heldOld(WHOLE)
    t.daily.fail = new MarketDataError('http', 'HTTP 500')
    expect((await quietly(() => t.collect('30m', '60d'))).out).toBe('failed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(10)
  })

  test('a daily request that answers no-data is failed too, not no-data: only the intraday request says that', async () => {
    const t = await heldOld(WHOLE)
    t.daily.fail = new MarketDataError('no-data')
    expect((await quietly(() => t.collect('30m', '60d'))).out).toBe('failed')
    expect(await isHeld(t)).toBe(true)
  })

  test('a held ticker\'s 1-hour answer with no overlap is terms-changed, with no daily request', async () => {
    const t = setup()
    t.seed(oldCandles(), '1h')
    await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
    t.intraday.bars = recent(WHOLE)
    t.daily.bars = [...bars(OLD, WHOLE), ...bars(RECENT, WHOLE)]
    expect(await t.collect('1h', '730d')).toBe('terms-changed')
    expect(t.daily.calls).toEqual([])
    expect(await isHeld(t)).toBe(true)
  })
})

describe('collectBars, a held ticker whose newest candle is inside the range asks the daily prices itself, once', () => {
  const stored = () => [at('2026-12-14', 0, 150_000n), at('2026-12-14', 12, WHOLE)]
  const ask: [string, string, string] = [TICKER, '2026-12-14', '2026-12-16']

  test('the daily answer reports the split, it is recorded, the stored closes are read again and agree: released and stored', async () => {
    const t = setup()
    t.seed(stored())
    await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
    t.daily.splits = [{ date: '2026-12-15', numerator: 2, denominator: 1 }]
    t.daily.bars = bars(['2026-12-14', '2026-12-15'], HALF)
    // the answer has an earlier regular day that agrees with its daily close (nothing compared would keep the hold)
    t.intraday.bars = day('2026-12-15', 2, HALF)
    expect(await t.collect('30m', '60d')).toBe('stored') // released, and the answer is stored in the same call
    expect(t.daily.calls).toEqual([ask])
    expect(t.recorder.calls).toHaveLength(1)
    expect(await isHeld(t)).toBe(false)
    expect(t.closes()).toEqual([75_000n, HALF, HALF, HALF])
  })

  test('a split the recorder leaves pending: split-pending, still held', async () => {
    const t = setup()
    t.seed(stored())
    await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
    t.daily.splits = [{ date: '2026-12-15', numerator: 2, denominator: 1 }]
    t.daily.bars = bars(['2026-12-14'], HALF)
    t.recorder.mode = 'pending'
    expect(await t.collect('30m', '60d')).toBe('split-pending')
    expect(await isHeld(t)).toBe(true)
    expect(t.closes()).toEqual([150_000n, WHOLE])
  })
})

describe('collectBars, a hold and "Start again" or nothing stored', () => {
  test('the ticker is restarted while the call is out (nothing stored, not held): terms-changed, nothing stored, and the ticker is not held again', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE), at('2026-12-14', 12, WHOLE)])
    await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
    t.intraday.meanwhile = async () => { expect(await t.f.priceBarRepo.restart(TICKER, '2026-12-16')).toBe('restarted') }
    t.intraday.bars = recent(WHOLE)
    expect(await t.collect()).toBe('terms-changed')
    expect(t.stored()).toEqual([])
    expect(await isHeld(t)).toBe(false)
    expect(t.daily.calls).toEqual([])
  })

  test('a ticker held with no stored candle of either size (a hold written after its restart) is released by the next call, which stores its answer', async () => {
    const t = setup()
    await t.f.priceBarRepo.tickers.hold(TICKER)
    t.intraday.bars = recent(WHOLE)
    expect(await t.collect()).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect(t.stored()).toHaveLength(65)
    expect(t.daily.calls).toEqual([])
  })

  test('a candle of the other size keeps the hold: nothing is released for a 30-minute answer while 1-hour candles are stored', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, WHOLE)], '1h')
    await t.f.priceBarRepo.tickers.hold(TICKER)
    t.intraday.bars = recent(WHOLE)
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toEqual([])
  })
})
