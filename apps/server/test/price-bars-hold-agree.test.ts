import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// A hold ends only on agreement: more than half of the compared candles of the held days within 2% of the stored close.
const WHOLE = 200_000n
const FOUR_FIFTHS = 160_000n // a factor of 0.8: the line of 1.1 sees it, and so did the calendar's entry
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const day = (date: string, n: number, close: bigint = WHOLE) => Array.from({ length: n }, (_, i) => at(date, i, close))
// 20 past candles: the 13 of 2026-12-14 and the first 7 of 2026-12-15 (today is 2026-12-16)
const twenty = (close: bigint = WHOLE) => [...day('2026-12-14', 13, close), ...day('2026-12-15', 7, close)]
const FIVE_FOR_FOUR = { effectiveOn: '2026-12-16', numerator: 5, denominator: 4 }
type T = ReturnType<typeof setup>
const isHeld = async (t: T) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held ?? false
const holdOf = async (t: T) => (await t.f.priceBarRepo.status()).find((r) => r.ticker === TICKER)?.hold

// held on a factor of 0.8 that the calendar saw; the entry is dismissed since (the collector is given no entry)
async function heldAtFactor() {
  const t = setup()
  t.seed(twenty())
  t.calendar.factors = [FIVE_FOR_FOUR]
  t.intraday.bars = twenty(FOUR_FIFTHS)
  expect(await t.collect()).toBe('terms-changed')
  expect(await isHeld(t)).toBe(true)
  t.calendar.factors = []
  return t
}

describe('collectBars, a held ticker is released only by candles that agree', () => {
  test('candles of the held days that still come back at the factor are not released, with no entry any more: terms-changed, still held', async () => {
    const t = await heldAtFactor()
    t.warnings.length = 0
    t.intraday.bars = [...twenty(FOUR_FIFTHS), ...day('2026-12-16', 2, FOUR_FIFTHS)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
    expect(t.warnings).toHaveLength(1)
    // the line of 1.1 holds it at the first comparison, no entry needed (it was held by the entry's factor alone before)
    expect(t.warnings[0]).toContain('terms changed, ticker held:')
    expect(t.warnings[0]).toContain('compared 20')
    expect(await holdOf(t)).toMatchObject({ compared: 20, differed: 20, factorPpm: 800_000 })
  })

  test('the same candles coming back equal: released and stored', async () => {
    const t = await heldAtFactor()
    t.intraday.bars = [...twenty(), ...day('2026-12-16', 2)]
    expect(await t.collect()).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect(await holdOf(t)).toBeNull()
    expect(t.stored()).toHaveLength(22)
  })

  test('candles within 2% of the stored ones agree; candles 7.5% away do not, though the line of 1.1 sees nothing', async () => {
    const near = await heldAtFactor()
    near.intraday.bars = [...twenty(204_000n), ...day('2026-12-16', 2)]
    expect(await near.collect()).toBe('stored')
    expect(await isHeld(near)).toBe(false)

    const away = await heldAtFactor()
    away.intraday.bars = twenty(215_000n) // 1.075 times: not 1.1, so it is no change of terms; and not 2%
    expect(await away.collect()).toBe('terms-changed')
    expect(await isHeld(away)).toBe(true)
    expect(away.closes()).toEqual(Array(20).fill(WHOLE))
  })

  test('only the candles up to and including the day the hold kept judge it: the ones after it agree whatever the terms', async () => {
    const t = setup()
    t.seed([...day('2026-12-09', 13), ...day('2026-12-10', 13), ...day('2026-12-11', 13, FOUR_FIFTHS)])
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 26, differed: 26, factorPpm: 800_000, through: '2026-12-10' })
    // the days up to the one kept still come back at 0.8; the day after agrees with its stored candles
    t.intraday.bars = [...day('2026-12-09', 13, FOUR_FIFTHS), ...day('2026-12-10', 13, FOUR_FIFTHS), ...day('2026-12-11', 13, FOUR_FIFTHS)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    // an answer that holds only the days after it compares nothing of the held days
    t.intraday.bars = day('2026-12-11', 13, FOUR_FIFTHS)
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    // the day kept, equal again, is enough on its own: released
    t.intraday.bars = [...day('2026-12-10', 13), ...day('2026-12-11', 13, FOUR_FIFTHS)]
    expect(await t.collect()).toBe('stored')
    expect(await isHeld(t)).toBe(false)
  })
})

describe('collectBars, stored closes of 0 are not a comparison', () => {
  test('a held ticker whose overlapping stored closes are all 0 is not released: nothing is compared, and no daily price is asked for', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, 0n), at('2026-12-14', 1, 0n)])
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 20, differed: 20, factorPpm: 500_000, through: null })
    t.intraday.bars = [...day('2026-12-14', 3), at('2026-12-15', 0, WHOLE)]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.daily.calls).toEqual([])
    expect(t.closes()).toEqual([0n, 0n])
  })
})

describe('collectBars, a held day that still comes back in other terms keeps the hold, whatever the days after it do', () => {
  const HELD_DAYS = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14']
  const HALF = 100_000n
  // five days stored at 200000, held through 2026-12-11 (today is 2026-12-16)
  async function heldFiveDays() {
    const t = setup()
    t.seed(HELD_DAYS.flatMap((d) => day(d, 13)))
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 39, differed: 39, factorPpm: 500_000, through: '2026-12-11' })
    return t
  }
  // the oldest held day still at half, the two after it equal
  const blocks = () => [...day('2026-12-09', 13, HALF), ...day('2026-12-10', 13), ...day('2026-12-11', 13)]

  test('the oldest held day at half and the later held days equal, with one candle of 2026-12-14 at twice (a revision after the day kept, which no longer outvotes it): terms-changed, still held, nothing stored', async () => {
    const t = await heldFiveDays()
    const revised = day('2026-12-14', 13)
    revised[5] = at('2026-12-14', 5, 2n * WHOLE)
    t.intraday.bars = [...blocks(), ...revised]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.closes()).toEqual(Array(65).fill(WHOLE))
    // the revision after the oldest held day no longer outvotes it: that day carries (13 of 13) and the first comparison holds it (196.16)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('terms changed, ticker held:')
    expect(t.warnings[0]).toContain('compared 13 differed 13 factor 500000')
  })

  test('the held days all equal with the same revision after them: released (the scoped comparison sees nothing differ)', async () => {
    const t = await heldFiveDays()
    const revised = day('2026-12-14', 13)
    revised[5] = at('2026-12-14', 5, 2n * WHOLE)
    t.intraday.bars = [...day('2026-12-09', 13), ...day('2026-12-10', 13), ...day('2026-12-11', 13), ...revised]
    expect(await t.collect()).toBe('stored')
    expect(await isHeld(t)).toBe(false)
  })
})

describe('collectBars, a held ticker whose answer compares nothing of the held days', () => {
  const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08'] // 70 trading days before 2026-12-16
  const RECENT = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']

  test('a 5-day, a 60-day and a 730-day answer with nothing of the held days in it: terms-changed each, no daily request, nothing stored, the hold as it was', async () => {
    const t = setup()
    t.seed(OLD.flatMap((d) => day(d, 13)))
    t.seed(OLD.flatMap((d) => day(d, 7)), '1h')
    const evidence = { compared: 65, differed: 65, factorPpm: 500_000, through: '2026-09-08' }
    await t.f.priceBarRepo.tickers.hold(TICKER, evidence)
    // the answer is in the same terms as the stored candles: only a comparison of candles can end the hold
    t.intraday.bars = RECENT.flatMap((d) => day(d, 13))
    for (const [size, range] of [['30m', '5d'], ['30m', '60d'], ['30m', '730d'], ['1h', '730d']] as const) {
      t.warnings.length = 0
      expect(await t.collect(size, range)).toBe('terms-changed')
      expect(await isHeld(t)).toBe(true)
      expect(t.warnings).toHaveLength(1)
      expect(t.warnings[0]).toContain('hold kept')
      expect(t.warnings[0]).toContain('compares no candle of the held days (through 2026-09-08)')
      expect(t.warnings[0]).toContain(`${TICKER} ${size}`)
    }
    // the only daily request is guard 3's, for the 60-day range (the newest stored candle is older than its start): none is made for the hold's sake
    expect(t.daily.calls).toEqual([[TICKER, '2026-09-08', '2026-12-16']])
    expect(t.stored()).toHaveLength(65)
    expect(t.stored('1h')).toHaveLength(35)
    expect(await holdOf(t)).toMatchObject({ compared: 65, differed: 65, factorPpm: 500_000 })
  })
})

describe('collectBars, a revised candle after the change does not move the day a hold kept', () => {
  const HALF = 100_000n
  test('a 5d answer holds with the day before the split; a later 60d with one candle after it revised keeps held_through there', async () => {
    const t = setup()
    t.seed([...day('2026-12-09', 13), ...day('2026-12-10', 13), ...day('2026-12-11', 13), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)])
    // the provider answers in the terms of a 1-for-2 split dated 2026-12-14: the three days before it at half, the two after as stored
    const answer = [...day('2026-12-09', 13, HALF), ...day('2026-12-10', 13, HALF), ...day('2026-12-11', 13, HALF), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)]
    t.intraday.bars = answer
    expect(await t.collect('30m', '5d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.heldThrough).toBe('2026-12-11')

    // one candle of the day after the split comes back revised by 12%
    t.intraday.bars = answer.map((b) => (b.tradeDate === '2026-12-15' && b.startAt === answer.find((c) => c.tradeDate === '2026-12-15')!.startAt ? { ...b, close: 112_000n } : b))
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.heldThrough).toBe('2026-12-11')
    expect(await holdOf(t)).toMatchObject({ compared: 39, differed: 39, factorPpm: 500_000 })
    expect(t.stored()).toHaveLength(65)
  })
})
