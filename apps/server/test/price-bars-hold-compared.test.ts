import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// Nothing compared is no evidence: a hold is released only by a comparison that was made, and a hold kept says why.
const WHOLE = 200_000n
const HALF = 100_000n
const at = (date: string, i: number, close: bigint, over: Partial<IntradayBar> = {}): IntradayBar => candle(date, i, { open: close, high: close, low: close, close, ...over })
const day = (date: string, n: number, close: bigint, over: Partial<IntradayBar> = {}) => Array.from({ length: n }, (_, i) => at(date, i, close, over))
const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
const RECENT = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']
const FIGURES = { compared: 20, differed: 20, factorPpm: 500_000 }
const EVIDENCE = { ...FIGURES, through: null }
const series = (dates: string[], close: bigint) => dates.map((date) => ({ date, close }))

// a held ticker with stored candles 70 trading days old, daily bars in one series that agrees with them, and no answer yet
async function heldOld() {
  const t = setup()
  t.seed(OLD.flatMap((d) => [at(d, 0, 150_000n), at(d, 12, WHOLE)]))
  await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
  t.daily.bars = [...series(OLD, WHOLE), ...series(RECENT, WHOLE)]
  return t
}
type T = Awaited<ReturnType<typeof heldOld>>
const isHeld = async (t: T) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held

describe('collectBars, stored closes of 0 are not a comparison', () => {
  test('a held ticker whose overlapping stored closes are all 0 is not released: the daily prices judge it, and they disagree', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, 0n), at('2026-12-14', 1, 0n)])
    await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
    t.intraday.bars = [...day('2026-12-14', 3, WHOLE), at('2026-12-15', 0, WHOLE)]
    t.daily.bars = [{ date: '2026-12-14', close: HALF }]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.daily.calls).toHaveLength(1)
    expect(t.closes()).toEqual([0n, 0n])
  })
})

describe('collectBars, an answer with nothing to compare with the daily closes does not release a hold', () => {
  test('an answer with only today\'s candles: terms-changed, still held, nothing stored; the next call, whose answer has an earlier regular candle that agrees, releases', async () => {
    const t = await heldOld()
    t.intraday.bars = day('2026-12-16', 3, WHOLE)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(10)

    t.intraday.bars = [...day('2026-12-15', 13, WHOLE), ...day('2026-12-16', 3, WHOLE)]
    expect(await t.collect('30m', '60d')).toBe('stored')
    expect(await isHeld(t)).toBe(false)
  })

  test('an answer with only pre-market and after-market candles of earlier days is the same', async () => {
    const t = await heldOld()
    t.intraday.bars = [...day('2026-12-14', 3, WHOLE, { session: 'pre' }), ...day('2026-12-15', 3, WHOLE, { session: 'post' })]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(10)
  })

  test('an answer whose earlier regular days have no daily bar compares nothing either', async () => {
    const t = await heldOld()
    t.daily.bars = series(OLD, WHOLE)
    t.intraday.bars = day('2026-12-15', 13, WHOLE)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
  })
})

describe('collectBars, a hold that is kept says why', () => {
  test('the stored closes against the daily closes: ticker, check and figures', async () => {
    const t = await heldOld()
    t.daily.bars = [...series(OLD, HALF), ...series(RECENT, HALF)]
    t.intraday.bars = RECENT.flatMap((d) => day(d, 13, HALF))
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('[price-bars]')
    expect(t.warnings[0]).toContain('hold kept')
    expect(t.warnings[0]).toContain('stored closes against daily closes')
    expect(t.warnings[0]).toContain(`${TICKER} 30m`)
    expect(t.warnings[0]).toContain('compared 5 differed 5 factor 500000')
    expect(t.warnings[0]).toContain('first 2026-09-01 stored 200000 fetched 100000')
  })

  test('the answer against the daily closes, and a step in the daily series with its two dates and closes', async () => {
    const answer = await heldOld()
    answer.daily.bars = [...series(OLD, WHOLE), ...series(RECENT, WHOLE)]
    answer.intraday.bars = RECENT.flatMap((d) => day(d, 13, HALF))
    expect(await answer.collect('30m', '60d')).toBe('terms-changed')
    expect(answer.warnings).toHaveLength(1)
    expect(answer.warnings[0]).toContain('answer against daily closes')
    expect(answer.warnings[0]).toContain('compared 5 differed 5 factor 500000')

    const step = await heldOld()
    step.daily.bars = [...series(OLD, WHOLE), ...series(RECENT, HALF)]
    step.intraday.bars = RECENT.flatMap((d) => day(d, 13, HALF))
    expect(await step.collect('30m', '60d')).toBe('terms-changed')
    expect(step.warnings).toHaveLength(1)
    expect(step.warnings[0]).toContain('daily closes step')
    expect(step.warnings[0]).toContain('2026-09-08 200000 to 2026-12-09 100000')
  })
})
