import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// A hold remembers the day its candles differed through: only candles dated on or before it say whether the hold may end.
const WHOLE = 200_000n
const HALF = 100_000n
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const day = (date: string, n: number, close: bigint) => Array.from({ length: n }, (_, i) => at(date, i, close))
const series = (dates: string[], close: bigint) => dates.map((date) => ({ date, close }))
const THROUGH = '2026-12-10' // today is 2026-12-16
const EVIDENCE = { compared: 26, differed: 26, factorPpm: 500_000, through: THROUGH }
const isHeld = async (t: ReturnType<typeof setup>) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held
const heldThrough = async (t: ReturnType<typeof setup>) => (await t.f.priceBarRepo.tickers.get(TICKER))?.heldThrough

// held through 2026-12-10: its two days stored in the old terms, the three days after in the new
async function heldMidway() {
  const t = setup()
  t.seed([...day('2026-12-09', 13, WHOLE), ...day('2026-12-10', 13, WHOLE), ...day('2026-12-11', 13, HALF), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)])
  await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
  return t
}

describe('collectBars, a held ticker is released only by candles dated on or before the day it kept', () => {
  test('an overlapping answer whose compared candles are all after it agrees and still holds: terms-changed, held, the day kept, no daily request', async () => {
    const t = await heldMidway()
    t.intraday.bars = [...day('2026-12-11', 13, HALF), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(await heldThrough(t)).toBe(THROUGH)
    expect(t.daily.calls).toEqual([])
    expect(t.stored()).toHaveLength(65)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept')
    expect(t.warnings[0]).toContain(`through ${THROUGH}`)
  })

  test('an overlapping answer that compares candles of the days up to it, and they agree: released, and the answer is stored', async () => {
    const t = await heldMidway()
    t.intraday.bars = [...day('2026-12-10', 13, HALF), ...day('2026-12-11', 13, HALF), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)].map((b) => (b.tradeDate === THROUGH ? { ...b, close: WHOLE, open: WHOLE, high: WHOLE, low: WHOLE } : b))
    expect(await t.collect()).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect(await heldThrough(t)).toBeNull()
  })

  test('an overlapping answer in which the candles up to it moved again is held, with the figures and the day it kept', async () => {
    const t = await heldMidway()
    t.intraday.bars = [...day('2026-12-09', 13, HALF), ...day('2026-12-10', 13, HALF), ...day('2026-12-11', 13, HALF)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(await heldThrough(t)).toBe(THROUGH)
    expect((await t.f.priceBarRepo.status())[0]!.hold).toMatchObject({ compared: 26, differed: 26, factorPpm: 500_000 })
  })

  test('a 60-day answer with nothing up to that day is judged by the daily prices: the stored closes up to the day against the daily closes, not the newest stored dates', async () => {
    const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
    const NEWER = ['2026-12-09', '2026-12-10', '2026-12-11']
    const t = setup()
    t.seed([...OLD.flatMap((d) => day(d, 13, WHOLE)), ...NEWER.flatMap((d) => day(d, 13, HALF))])
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-08' })
    // the provider's daily prices are all in the new terms, the stored candles after the day it kept are too, and the ones up to it are not
    t.daily.bars = series([...OLD, ...NEWER, '2026-12-14', '2026-12-15'], HALF)
    t.intraday.bars = ['2026-12-14', '2026-12-15'].flatMap((d) => day(d, 13, HALF))
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    // the request starts at the oldest of the five dates up to the day the hold kept
    expect(t.daily.calls).toEqual([[TICKER, '2026-09-01', '2026-12-16']])
    expect(t.warnings.at(-1)).toContain('stored closes against daily closes')
    expect(t.warnings.at(-1)).toContain('compared 5 differed 5')
  })

  test('the same ticker once the split is reported: the stored candles up to the day are adjusted, the hold ends and the answer is stored in that call', async () => {
    const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
    const t = setup()
    t.seed([...OLD.flatMap((d) => day(d, 13, WHOLE)), ...day('2026-12-11', 13, HALF)])
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-08' })
    t.daily.bars = series([...OLD, '2026-12-11', '2026-12-14', '2026-12-15'], HALF)
    t.daily.splits = [{ date: '2026-10-20', numerator: 2, denominator: 1 }]
    t.intraday.bars = ['2026-12-14', '2026-12-15'].flatMap((d) => day(d, 13, HALF))
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect(await heldThrough(t)).toBeNull()
    expect(new Set(t.closes())).toEqual(new Set([HALF]))
    expect(t.stored()).toHaveLength(5 * 13 + 13 + 26)
  })
})

describe('collectBars, an answer that holds nothing to compare', () => {
  test('a literally empty answer for a held ticker with old candles: terms-changed and still held, with a 5-day and a 60-day range', async () => {
    for (const range of ['5d', '60d'] as const) {
      const t = setup()
      t.seed(['2026-09-01', '2026-09-02'].flatMap((d) => day(d, 13, WHOLE)))
      await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-02' })
      t.daily.bars = series(['2026-09-01', '2026-09-02', '2026-12-15'], WHOLE)
      t.intraday.bars = []
      expect(await t.collect('30m', range)).toBe('terms-changed')
      expect(await isHeld(t)).toBe(true)
      expect(t.stored()).toHaveLength(26)
    }
  })
})

describe('collectBars, a hold kept by a check that cannot compare says so', () => {
  test('a 1-hour answer: the daily prices judge the 30-minute size only', async () => {
    const t = setup()
    t.seed(day('2026-09-01', 7, WHOLE), '1h')
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-01' })
    t.intraday.bars = day('2026-12-14', 7, HALF)
    expect(await t.collect('1h', '730d')).toBe('terms-changed')
    expect(t.daily.calls).toEqual([])
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept')
    expect(t.warnings[0]).toContain('only the 30-minute size')
    expect(t.warnings[0]).toContain(`${TICKER} 1h`)
  })

  test('a 30-minute answer of a ticker with no stored 30-minute candle on or before the day: no stored candle to compare', async () => {
    const t = setup()
    t.seed(day('2026-09-01', 7, WHOLE), '1h')
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-01' })
    t.intraday.bars = day('2026-12-14', 13, HALF)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept, no stored candle to compare')
    expect(t.warnings[0]).toContain(`${TICKER} 30m`)
  })
})
