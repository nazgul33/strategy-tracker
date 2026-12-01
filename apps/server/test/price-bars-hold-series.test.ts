import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// A hold is released on the daily prices only when they are one series: the stored candles agree with the daily closes of the old
// days and the answer with those of the recent days, and the daily closes of the old days and of the recent days must agree too.
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08'] // 70 trading days before 2026-12-16
const RECENT = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']
const FIGURES = { compared: 20, differed: 20, factorPpm: 500_000 }
const EVIDENCE = { ...FIGURES, through: null }
const series = (dates: string[], close: bigint) => dates.map((date) => ({ date, close }))

// a held ticker: stored candles closing at `old`, an answer at `recent`, and daily bars in the same two terms
async function held(old: bigint, recent: bigint) {
  const t = setup()
  t.seed(OLD.flatMap((d) => [at(d, 0, 150_000n), at(d, 12, old)]))
  await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
  t.intraday.bars = RECENT.flatMap((d) => Array.from({ length: 13 }, (_, i) => at(d, i, recent)))
  t.daily.bars = [...series(OLD, old), ...series(RECENT, recent)]
  return t
}
type T = Awaited<ReturnType<typeof held>>
const isHeld = async (t: T) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held
const holdOf = async (t: T) => (await t.f.priceBarRepo.status()).find((r) => r.ticker === TICKER)?.hold

describe('collectBars, the daily prices of a hold are judged as one series', () => {
  test('the stored candles agree with the old daily closes and the answer with the recent ones, but the daily series halves between two days: still held, nothing stored', async () => {
    for (const range of ['5d', '60d'] as const) {
      const t = await held(200_000n, 100_000n)
      expect(await t.collect('30m', range)).toBe('terms-changed')
      expect(await isHeld(t)).toBe(true)
      expect(await holdOf(t)).toMatchObject(FIGURES)
      expect(t.stored()).toHaveLength(10)
      expect(t.daily.calls).toHaveLength(range === '5d' ? 0 : 1) // a 5-day answer asks no daily prices
    }
  })

  test('the same step the other way (the daily series doubles) holds too', async () => {
    const t = await held(100_000n, 200_000n)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
  })

  test('the split is reported and the daily series is adjusted (no step; the closes move by less than 1.4 from day to day): released', async () => {
    const t = await held(200_000n, 100_000n)
    t.daily.splits = [{ date: '2026-10-20', numerator: 2, denominator: 1 }]
    // after the record the stored candles are at 100000; the old daily closes stay within 1.4 of them and of each other
    t.daily.bars = [
      ...series(OLD, 100_000n).map((b, i) => ({ ...b, close: 100_000n + BigInt(i) * 8_000n })),
      ...series(RECENT, 100_000n),
    ]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(t.recorder.calls).toHaveLength(1)
    expect(await isHeld(t)).toBe(false)
  })

  test('a step of a factor just under 1.4 is released, exactly 1.4 is not', async () => {
    const under = await held(100_000n, 72_000n) // 100000 / 72000 = 1.389
    expect(await under.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(under)).toBe(false)

    const exact = await held(140_000n, 100_000n)
    expect(await exact.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(exact)).toBe(true)
  })

  test('a step before the oldest compared stored date is not in the request\'s range, so it is not seen', async () => {
    const t = await held(200_000n, 200_000n)
    t.daily.bars = [{ date: '2026-08-31', close: 400_000n }, ...t.daily.bars]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
  })

  test('a daily close of 0 or less is skipped, not a step', async () => {
    const t = await held(200_000n, 200_000n)
    t.daily.bars = [...series(OLD, 200_000n), { date: '2026-10-01', close: 0n }, ...series(RECENT, 200_000n)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
  })
})
