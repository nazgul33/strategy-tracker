import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

const WHOLE = 200_000n
const SIXTY_PERCENT = 120_000n // 200000 / 120000 = 1.67: a revision, not a change of terms
const HALF = 100_000n
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
// n candles of one day, from the open
const day = (date: string, n: number, close: bigint = WHOLE) => Array.from({ length: n }, (_, i) => at(date, i, close))
// 20 past candles: the 13 of 2026-12-14 and the first 7 of 2026-12-15 (today is 2026-12-16)
const twenty = (close: bigint = WHOLE) => [...day('2026-12-14', 13, close), ...day('2026-12-15', 7, close)]
const hold = async (t: ReturnType<typeof setup>) => (await t.f.priceBarRepo.status()).find((r) => r.ticker === TICKER)?.hold

describe('collectBars, a hold starts only when most of the compared candles moved', () => {
  test('one of 20 comes back at 60% of its close: stored, not held, the stored candle unchanged, one line says revised', async () => {
    const t = setup()
    t.seed(twenty())
    const revised = twenty()
    revised[3] = at('2026-12-14', 3, SIXTY_PERCENT)
    t.intraday.bars = revised
    expect(await t.collect()).toBe('stored')
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.held ?? false).toBe(false)
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('revised')
    expect(t.warnings[0]).toContain(`${TICKER} 30m 5d`)
    // the 13 candles up to the day of the one that differs: the 7 of the day after it say nothing about it
    expect(t.warnings[0]).toContain('compared 13')
    expect(t.warnings[0]).toContain('differed 1')
    expect(t.warnings[0]).toContain(new Date(candle('2026-12-14', 3).startAt * 1000).toISOString())
    expect(t.warnings[0]).toContain(`stored ${WHOLE}`)
    expect(t.warnings[0]).toContain(`fetched ${SIXTY_PERCENT}`)
  })

  test('the same for a held ticker: it is released and the answer is stored', async () => {
    const t = setup()
    t.seed(twenty())
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 1, differed: 1, factorPpm: 600_000, through: null })
    const revised = [...twenty(), ...day('2026-12-16', 2)]
    revised[3] = at('2026-12-14', 3, SIXTY_PERCENT)
    t.intraday.bars = revised
    expect(await t.collect()).toBe('stored')
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.held).toBe(false)
    expect(await hold(t)).toBeNull()
    expect(t.stored()).toHaveLength(22)
    expect(t.stored()[3]!.close).toBe(WHOLE)
    expect(t.warnings).toHaveLength(1)
  })

  test('20 stored and 20 come back at half: terms-changed, held with the figures, one line, nothing stored', async () => {
    const t = setup()
    t.seed(twenty())
    t.intraday.bars = [...twenty(HALF), ...day('2026-12-16', 2, HALF)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await hold(t)).toMatchObject({ compared: 20, differed: 20, factorPpm: 500_000 })
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain(`${TICKER} 30m 5d`)
    expect(t.warnings[0]).toContain('compared 20')
    expect(t.warnings[0]).toContain('differed 20')
    expect(t.warnings[0]).toContain('factor 500000')
    expect(t.warnings[0]).toContain(new Date(candle('2026-12-14', 0).startAt * 1000).toISOString())
    expect(t.warnings[0]).not.toContain('revised')
  })

  test('one stored candle in the 5-day overlap that differs holds the ticker; a 60-day answer that overlaps 40 stored candles releases it', async () => {
    const t = setup()
    // 39 older candles, and the three that the 5-day answer overlaps (three, not one: fewer than MIN_DIFFERED moved candles are revisions)
    const older = [...day('2026-11-18', 13), ...day('2026-11-19', 13), ...day('2026-11-20', 13)]
    t.seed([...older, ...day('2026-12-15', 3)])
    t.intraday.bars = [...day('2026-12-15', 3, SIXTY_PERCENT), at('2026-12-15', 3, SIXTY_PERCENT)]
    expect(await t.collect()).toBe('terms-changed')
    expect(await hold(t)).toMatchObject({ compared: 3, differed: 3, factorPpm: 600_000 })
    expect(t.stored()).toHaveLength(42)

    // the 60-day answer overlaps 42 stored candles, of which two come back revised: below the minimum
    t.intraday.bars = [...older, at('2026-12-15', 0, SIXTY_PERCENT), at('2026-12-15', 1, SIXTY_PERCENT), at('2026-12-15', 2, WHOLE), at('2026-12-15', 3, WHOLE)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.held).toBe(false)
    expect(await hold(t)).toBeNull()
    expect(t.stored()).toHaveLength(43)
    expect(t.stored().find((r) => r.startAt === candle('2026-12-15', 0).startAt)!.close).toBe(WHOLE)
    expect(t.warnings).toHaveLength(2)
    expect(t.warnings[1]).toContain('revised')
    expect(t.warnings[1]).toContain('compared 42')
  })

  // the candles of `twenty()` that come back at half: the first `n` of 2026-12-14 and, when `last`, the first of 2026-12-15
  const halved = (n: number, last: boolean): IntradayBar[] => twenty().map((b, i) => (i < n || (last && i === 13) ? at(b.tradeDate, i % 13, HALF) : b))

  test('exactly half of the compared candles differing is stored', async () => {
    const t = setup()
    t.seed(twenty())
    // 6 of the 13 of 12-14 and 4 of the 7 of 12-15: neither day has more than half of its candles up to it moved, and all 20 count
    t.intraday.bars = twenty().map((b, i) => (i < 6 || (i >= 13 && i < 17) ? at(b.tradeDate, i % 13, HALF) : b))
    expect(await t.collect()).toBe('stored')
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.held ?? false).toBe(false)
    expect(t.closes()).toEqual(Array(20).fill(WHOLE))
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('compared 20')
    expect(t.warnings[0]).toContain('differed 10')
  })

  test('11 of 20 differing is more than half: held, with the figures of 12-14, where the candles mostly moved (the one candle of 12-15 is a revision after it)', async () => {
    const t = setup()
    t.seed(twenty())
    t.intraday.bars = halved(10, true)
    expect(await t.collect()).toBe('terms-changed')
    expect(await hold(t)).toMatchObject({ compared: 13, differed: 10, factorPpm: 500_000 })
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.heldThrough).toBe('2026-12-14')
  })

  test('10 of 20 differing, all of them on the first day: only the 13 candles up to that day count, so it is held', async () => {
    const t = setup()
    t.seed(twenty())
    t.intraday.bars = halved(10, false)
    expect(await t.collect()).toBe('terms-changed')
    expect(await hold(t)).toMatchObject({ compared: 13, differed: 10, factorPpm: 500_000 })
    expect((await t.f.priceBarRepo.tickers.get(TICKER))?.heldThrough).toBe('2026-12-14')
  })

  test('a candle of today that differs is not compared, so it never counts toward a hold', async () => {
    const t = setup()
    t.seed([...twenty(), ...day('2026-12-16', 2)])
    t.intraday.bars = [...twenty(), ...day('2026-12-16', 2, HALF)]
    expect(await t.collect()).toBe('stored')
    expect(t.warnings).toHaveLength(0)
    expect(t.stored().filter((r) => r.tradeDate === '2026-12-16').map((r) => r.close)).toEqual([HALF, HALF])
  })
})
