import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// A hold whose held days no answer compares (they are older than the provider's window, or the answer holds none of them) ends when a
// provider's split recorded after the hold explains it: the stored candles of the held days were adjusted for it, and are in the
// provider's terms again. The hold kept 2026-10-02 (older than the 60 days a `60d` answer reaches back from 2026-12-16) at the factor 2; the provider's 1-for-2 split of 2026-10-05 was recorded after it.
const T0 = Date.parse('2026-10-06T13:00:00Z')
const NOW = 200_000n // the terms of the provider now; the stored candles of the held days were adjusted to them by the recorded split
const day = (date: string, n: number, close: bigint): IntradayBar[] => Array.from({ length: n }, (_, i) => candle(date, i, { open: close, high: close, low: close, close }))
const HELD_DAYS = ['2026-09-30', '2026-10-01', '2026-10-02']
const EVIDENCE = { compared: 39, differed: 39, factorPpm: 2_000_000 as number | null, through: '2026-10-02' }
const isHeld = async (t: ReturnType<typeof setup>) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held

// held since T0 through 2026-12-02, its candles stored; the answer holds the days after the split only
async function heldAdjusted(over: { evidence?: typeof EVIDENCE; ratio?: [number, number] } = {}) {
  const t = setup()
  t.seed(HELD_DAYS.flatMap((d) => day(d, 13, NOW)))
  await t.f.priceBarRepo.tickers.hold(TICKER, over.evidence ?? EVIDENCE)
  t.f.tickerRows.get(TICKER)!.heldAt = T0
  const [numerator, denominator] = over.ratio ?? [1, 2]
  t.f.priceSplits.push({ ticker: TICKER, effectiveOn: '2026-10-05', numerator, denominator, source: 'provider', recordedAt: '2026-10-06 13:00:01', recordedAtMs: T0 + 1000 })
  t.intraday.bars = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15'].flatMap((d) => day(d, 13, NOW))
  return t
}

describe('collectBars, a recorded split that adjusted the held days ends a hold no answer compares', () => {
  test('a 60d answer that compares nothing of the held days is released by a fitting recorded split, and stored', async () => {
    const t = await heldAdjusted()
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
    expect((await t.f.priceBarRepo.status())[0]!.releasedAt).not.toBeNull()
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toStartWith("[price-bars] hold released, a recorded split adjusted the held days by the hold's factor:")
    expect(t.warnings[0]).toContain(`${TICKER} 30m 60d`)
    expect(t.warnings[0]).toContain('2026-10-05 1-for-2')
    expect(t.warnings[0]).toContain('factor 2000000')
    expect(t.stored()).toHaveLength(8 * 13)
    expect(t.stored().map((r) => r.tradeDate)).toContain('2026-12-15')
  })

  test('a 5d answer keeps the hold (C3): terms-changed, still held, nothing stored', async () => {
    const t = await heldAdjusted()
    expect(await t.collect('30m', '5d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(3 * 13)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept, answer compares no candle of the held days (through 2026-10-02)')
  })

  test('no fitting split keeps the hold', async () => {
    const t = await heldAdjusted({ ratio: [2, 1] })
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(3 * 13)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept, answer compares no candle of the held days (through 2026-10-02)')
  })

  test('a split recorded before the hold began keeps it', async () => {
    const t = await heldAdjusted()
    t.f.tickerRows.get(TICKER)!.heldAt = T0 + 2000
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
  })

  test('a hold made before the deploy with no factor is never released this way', async () => {
    const t = await heldAdjusted({ evidence: { ...EVIDENCE, factorPpm: null } })
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(3 * 13)
    expect(t.warnings[0]).toContain('hold kept, answer compares no candle of the held days')
  })

  test('a 60d answer with no finished candle keeps the hold, though a recorded split fits', async () => {
    const t = await heldAdjusted()
    t.intraday.bars = []
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(3 * 13)
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('hold kept, answer compares no candle of the held days (through 2026-10-02)')
  })

  test('a 60d answer whose window still reaches the held days keeps the hold, though a recorded split fits', async () => {
    const t = setup()
    t.seed(['2026-11-30', '2026-12-01', '2026-12-02'].flatMap((d) => day(d, 13, NOW)))
    await t.f.priceBarRepo.tickers.hold(TICKER, { ...EVIDENCE, through: '2026-12-02' })
    t.f.tickerRows.get(TICKER)!.heldAt = T0
    t.f.priceSplits.push({ ticker: TICKER, effectiveOn: '2026-12-04', numerator: 1, denominator: 2, source: 'provider', recordedAt: '2026-10-06 13:00:01', recordedAtMs: T0 + 1000 })
    t.intraday.bars = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15'].flatMap((d) => day(d, 13, NOW))
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(3 * 13)
    expect(t.warnings[0]).toContain('hold kept, answer compares no candle of the held days (through 2026-12-02)')
  })
})
