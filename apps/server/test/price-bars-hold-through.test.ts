import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// A hold remembers the day its candles differed through: only candles dated on or before it say whether the hold may end.
const WHOLE = 200_000n
const HALF = 100_000n
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const day = (date: string, n: number, close: bigint) => Array.from({ length: n }, (_, i) => at(date, i, close))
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

  test('a 60-day answer with nothing up to that day stays held: no daily request, the candles after the day kept do not judge it', async () => {
    const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
    const NEWER = ['2026-12-09', '2026-12-10', '2026-12-11']
    const t = setup()
    t.seed([...OLD.flatMap((d) => day(d, 13, WHOLE)), ...NEWER.flatMap((d) => day(d, 13, HALF))])
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-08' })
    // the stored candles after the day it kept are in the new terms, and the ones up to it are not
    t.intraday.bars = [...NEWER, '2026-12-14', '2026-12-15'].flatMap((d) => day(d, 13, HALF))
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(await heldThrough(t)).toBe('2026-09-08')
    expect(t.daily.calls).toEqual([])
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('compares no candle of the held days (through 2026-09-08)')
    expect(t.stored()).toHaveLength(8 * 13)
  })
})

describe('collectBars, a small-factor block on the oldest held day', () => {
  test('196.16: a 1.25 block on the oldest held day keeps the hold', async () => {
    const t = setup()
    t.seed(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14'].flatMap((d) => day(d, 13, WHOLE)))
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 39, differed: 39, factorPpm: 800_000, through: '2026-12-11' })
    const revised = day('2026-12-14', 13, WHOLE)
    revised[5] = at('2026-12-14', 5, 2n * WHOLE)
    // the oldest held day comes back at 0.8 (a 1.25 block), the two later held days equal, one candle after the day kept at twice
    t.intraday.bars = [...day('2026-12-09', 13, 160_000n), ...day('2026-12-10', 13, WHOLE), ...day('2026-12-11', 13, WHOLE), ...revised]
    expect(await t.collect()).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(52)
    expect(t.closes()).toEqual(Array(52).fill(WHOLE))
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('compared 13 differed 13 factor 800000')
  })
})

describe('collectBars, an answer that holds nothing to compare', () => {
  test('a literally empty answer for a held ticker with old candles: terms-changed and still held, with a 5-day and a 60-day range', async () => {
    for (const range of ['5d', '60d'] as const) {
      const t = setup()
      t.seed(['2026-09-01', '2026-09-02'].flatMap((d) => day(d, 13, WHOLE)))
      await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-02' })
      t.intraday.bars = []
      expect(await t.collect('30m', range)).toBe('terms-changed')
      expect(await isHeld(t)).toBe(true)
      expect(t.stored()).toHaveLength(26)
    }
  })
})

describe('collectBars, a hold kept because nothing could be compared says so', () => {
  test('a 1-hour answer that overlaps none of the held days', async () => {
    const t = setup()
    t.seed(day('2026-09-01', 7, WHOLE), '1h')
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-01' })
    t.intraday.bars = day('2026-12-14', 7, HALF)
    expect(await t.collect('1h', '730d')).toBe('terms-changed')
    expect(t.daily.calls).toEqual([])
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept, answer compares no candle of the held days (through 2026-09-01)')
    expect(t.warnings[0]).toContain(`${TICKER} 1h`)
  })

  test('a 30-minute answer of a ticker with no stored 30-minute candle on or before the day', async () => {
    const t = setup()
    t.seed(day('2026-09-01', 7, WHOLE), '1h')
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-09-01' })
    t.intraday.bars = day('2026-12-14', 13, HALF)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept, answer compares no candle of the held days (through 2026-09-01)')
    expect(t.warnings[0]).toContain(`${TICKER} 30m`)
  })
})

describe('collectBars, a revised candle after the change does not move the day a hold kept', () => {
  test('a 5d answer holds with the day before the split; a later 60d with one candle after it revised keeps held_through there', async () => {
    const t = setup()
    t.seed([...day('2026-12-09', 13, WHOLE), ...day('2026-12-10', 13, WHOLE), ...day('2026-12-11', 13, WHOLE), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)])
    // the provider answers in the terms of a 1-for-2 split dated 2026-12-14: the three days before it at half, the two after as stored
    const answer = [...day('2026-12-09', 13, HALF), ...day('2026-12-10', 13, HALF), ...day('2026-12-11', 13, HALF), ...day('2026-12-14', 13, HALF), ...day('2026-12-15', 13, HALF)]
    t.intraday.bars = answer
    expect(await t.collect('30m', '5d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(await heldThrough(t)).toBe('2026-12-11')

    // one candle of the day after the split comes back revised by 12%
    t.intraday.bars = answer.map((b) => (b.tradeDate === '2026-12-15' && b.startAt === answer.find((c) => c.tradeDate === '2026-12-15')!.startAt ? { ...b, close: 112_000n } : b))
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(await heldThrough(t)).toBe('2026-12-11')
    expect((await t.f.priceBarRepo.status())[0]!.hold).toMatchObject({ compared: 39, differed: 39, factorPpm: 500_000 })
    expect(t.stored()).toHaveLength(65)
  })
})
