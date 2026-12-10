import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, TWO_FOR_ONE, setup } from './price-bars-collect-fixture'
import { quietly } from './split-recorder-fixture'

// The collector looks for the factor of every split the calendar lists: a split of a factor under 1.1 is never stored in mixed terms.
const WHOLE = 200_000n
const HALF = 100_000n
const FOUR_FIFTHS = 160_000n // 5-for-4: 200000 * 4 / 5
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const day = (date: string, n: number, close: bigint = WHOLE) => Array.from({ length: n }, (_, i) => at(date, i, close))
// 20 past candles: the 13 of 2026-12-14 and the first 7 of 2026-12-15 (today is 2026-12-16)
const twenty = (close: bigint = WHOLE) => [...day('2026-12-14', 13, close), ...day('2026-12-15', 7, close)]
const FIVE_FOR_FOUR = { effectiveOn: '2026-12-16', numerator: 5, denominator: 4 }
const holdOf = async (t: ReturnType<typeof setup>) => (await t.f.priceBarRepo.status()).find((r) => r.ticker === TICKER)?.hold
const isHeld = async (t: ReturnType<typeof setup>) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held ?? false

describe('collectBars, a split that the calendar lists', () => {
  test('a 5-for-4 entry dated today and 20 stored candles that come back at 0.8: terms-changed, held with the figures, nothing stored', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [FIVE_FOR_FOUR]
    t.intraday.bars = twenty(FOUR_FIFTHS)
    expect(await t.collect()).toBe('terms-changed')
    expect(await holdOf(t)).toMatchObject({ compared: 20, differed: 20, factorPpm: 800_000 })
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.heldThrough).toBe('2026-12-15')
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
    expect(t.calendar.calls).toEqual([[TICKER, '2026-12-16']])
  })

  test('the same answer with no entry is held by the line of 1.1, which sees a factor of 0.8 (the line of 1.4 did not)', async () => {
    const t = setup()
    t.seed(twenty())
    t.intraday.bars = [...twenty(FOUR_FIFTHS), ...day('2026-12-16', 2, FOUR_FIFTHS)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('terms changed, ticker held:')
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
  })

  test('196.9 and 189.3: an unlisted 5-for-4 is held by the line of 1.1', async () => {
    const t = setup()
    t.seed(twenty())
    t.intraday.bars = twenty(FOUR_FIFTHS)
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(await holdOf(t)).toMatchObject({ compared: 20, differed: 20, factorPpm: 800_000 })
    expect(t.stored()).toHaveLength(20)
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
  })

  test('the log line is the calendar\'s: ticker, size, range, the entry\'s day and ratio, the figures; not the line of 1.1', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [{ effectiveOn: '2026-12-16', numerator: 2, denominator: 1 }]
    t.intraday.bars = twenty(HALF)
    expect(await t.collect()).toBe('terms-changed')
    expect(await holdOf(t)).toMatchObject({ compared: 20, differed: 20, factorPpm: 500_000 })
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('[price-bars] terms changed as the split calendar lists, ticker held:')
    expect(t.warnings[0]).not.toContain('terms changed, ticker held')
    expect(t.warnings[0]).toContain(`${TICKER} 30m 5d`)
    expect(t.warnings[0]).toContain('2026-12-16')
    expect(t.warnings[0]).toContain('2-for-1')
    expect(t.warnings[0]).toContain('compared 20')
    expect(t.warnings[0]).toContain('matched 20')
    expect(t.warnings[0]).toContain('factor 500000')
  })

  test('an entry dated three trading days ahead with the candles changed: held', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [{ effectiveOn: '2026-12-21', numerator: 5, denominator: 4 }]
    t.intraday.bars = twenty(FOUR_FIFTHS)
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
  })

  test('exactly half of the compared candles matching does not hold by it (and the line of 1.1 sees nothing: no day has most of its candles up to it moved)', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [FIVE_FOR_FOUR]
    // 6 of the 13 of 12-14 and 4 of the 7 of 12-15, not the first 10: 10 of the 13 of the first day would carry it for the line of 1.1
    t.intraday.bars = twenty().map((b, i) => (i < 6 || (i >= 13 && i < 17) ? { ...b, open: FOUR_FIFTHS, high: FOUR_FIFTHS, low: FOUR_FIFTHS, close: FOUR_FIFTHS } : b))
    expect(await t.collect()).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
  })

  test('11 of 20 matching holds', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [FIVE_FOR_FOUR]
    t.intraday.bars = twenty().map((b, i) => (i < 11 ? { ...b, open: FOUR_FIFTHS, high: FOUR_FIFTHS, low: FOUR_FIFTHS, close: FOUR_FIFTHS } : b))
    expect(await t.collect()).toBe('terms-changed')
    expect(await holdOf(t)).toMatchObject({ compared: 20, differed: 11, factorPpm: 800_000 })
  })

  test('one compared candle that matches holds', async () => {
    const t = setup()
    t.seed([at('2026-12-15', 0, WHOLE)])
    t.calendar.factors = [FIVE_FOR_FOUR]
    t.intraday.bars = [at('2026-12-15', 0, FOUR_FIFTHS), at('2026-12-15', 1, FOUR_FIFTHS)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await holdOf(t)).toMatchObject({ compared: 1, differed: 1, factorPpm: 800_000 })
  })

  test('an entry dated before every compared candle compares nothing: the line of 1.1 holds it, not the calendar', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [{ effectiveOn: '2026-12-14', numerator: 5, denominator: 4 }]
    t.intraday.bars = twenty(FOUR_FIFTHS)
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('terms changed, ticker held:')
  })

  test('the first entry that matches holds: an earlier one that does not match is passed over, and the line names the one that did', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [{ effectiveOn: '2026-12-16', numerator: 3, denominator: 2 }, FIVE_FOR_FOUR]
    t.intraday.bars = twenty(FOUR_FIFTHS)
    expect(await t.collect()).toBe('terms-changed')
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('5-for-4')
    expect(t.warnings[0]).not.toContain('3-for-2')
  })

  test('the entry is looked for in a 1-hour answer too', async () => {
    const t = setup()
    t.seed([at('2026-12-15', 0, WHOLE)], '1h')
    t.calendar.factors = [FIVE_FOR_FOUR]
    t.intraday.bars = [at('2026-12-15', 0, FOUR_FIFTHS)]
    expect(await t.collect('1h', '730d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
  })

  test('a calendar that cannot be read answers failed and stores nothing', async () => {
    const t = setup()
    t.seed(twenty())
    t.deps.calendarFactors = async () => { throw new Error('calendar down') }
    t.intraday.bars = [...twenty(), ...day('2026-12-16', 2)]
    expect((await quietly(() => t.collect())).out).toBe('failed')
    expect(t.stored()).toHaveLength(20)
  })

  test('a held ticker whose candles still come back at the listed factor stays held, and is not released', async () => {
    const t = setup()
    t.seed(twenty())
    t.calendar.factors = [FIVE_FOR_FOUR]
    t.intraday.bars = twenty(FOUR_FIFTHS)
    expect(await t.collect()).toBe('terms-changed')
    t.warnings.length = 0
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    // the calendar's check runs before the release, for a held ticker too
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('terms changed as the split calendar lists')
    expect(t.warnings[0]).not.toContain('hold kept')
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
  })

  test('then the provider reports the split and the calendar no longer lists it: the next call agrees, releases and stores', async () => {
    const t = setup()
    const before = [...day('2026-12-11', 13), ...day('2026-12-14', 13)]
    t.seed(before)
    t.calendar.factors = [{ effectiveOn: TWO_FOR_ONE.date, numerator: 2, denominator: 1 }]
    const halved = [...day('2026-12-11', 13, HALF), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)]
    t.intraday.bars = halved
    expect(await t.collect()).toBe('terms-changed')
    expect(await holdOf(t)).toMatchObject({ compared: 26, differed: 26, factorPpm: 500_000 })
    expect(t.stored()).toHaveLength(26)

    // the provider reports it: the recorder records it and the stored candles are put into its terms
    t.intraday.splits = [TWO_FOR_ONE]
    t.calendar.factors = []
    expect(await t.collect()).toBe('stored')
    expect(t.recorder.calls.filter((c) => c.length > 0)).toEqual([[TWO_FOR_ONE]])
    expect(await isHeld(t)).toBe(false)
    expect(new Set(t.closes())).toEqual(new Set([HALF]))
    expect(t.stored()).toHaveLength(39)
  })
})
