import { describe, expect, test } from 'bun:test'
import { nextTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// The two reproductions of the branch review: a revised candle never holds a ticker, and a hold that nothing overlaps is not ended by the provider's report.
const WHOLE = 200_000n
const HALF = 100_000n
const REVISED = 120_000n // one corrected candle, 60% of its close
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })
const hold = async (t: ReturnType<typeof setup>) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held ?? false

describe('collectBars, the reviewers\' reproductions', () => {
  test('one candle revised from 100 to 60 never holds a ticker over 70 trading days of runs', async () => {
    const t = setup()
    const start = '2026-12-16'
    const fiveDays = (today: ISODate): ISODate[] => {
      const days = [today]
      while (days.length < 5) days.unshift(prevTradingDay(days[0]!))
      return days
    }
    // the history until the day before: two candles a day
    t.seed(fiveDays(prevTradingDay(start)).flatMap((d) => [at(d, 0, WHOLE), at(d, 12, WHOLE)]))
    let today: ISODate = start
    for (let n = 0; n < 70; n++, today = nextTradingDay(today)) {
      t.clock.today = today
      t.clock.now = new Date(`${today}T23:30:00Z`)
      t.intraday.bars = fiveDays(today).flatMap((d) => [at(d, 0, WHOLE), at(d, 12, WHOLE)])
      if (n === 0) {
        // the provider corrects one candle of the day before
        const before = prevTradingDay(today)
        t.intraday.bars = t.intraday.bars.map((b) => (b.tradeDate === before && b.startAt === candle(before, 0).startAt ? { ...b, close: REVISED } : b))
      }
      expect(await t.collect()).toBe('stored')
      expect(await hold(t)).toBe(false)
    }
    expect(t.warnings).toHaveLength(1)
    expect(t.warnings[0]).toContain('revised')
    // the corrected candle was not taken: earlier days are insert-only
    expect(t.stored().find((r) => r.startAt === candle(prevTradingDay(start), 0).startAt)!.close).toBe(WHOLE)
    expect(t.stored().length).toBeGreaterThan(70 * 2)
  })

  test('a split reported after the stored candles left the 60-day window is recorded and puts them into its terms, and nothing ends the hold: nothing is stored', async () => {
    const t = setup()
    const old = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
    const recent = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']
    t.seed(old.flatMap((d) => [at(d, 0, WHOLE), at(d, 12, WHOLE)]))
    // the provider's prices came back at half, with no split reported: a 60-day answer with nothing stored in it, held for 70 trading days
    await t.f.priceBarRepo.tickers.hold(TICKER, { compared: 1, differed: 1, factorPpm: 500_000, through: null })
    t.intraday.bars = recent.flatMap((d) => [at(d, 0, HALF), at(d, 12, HALF)])
    // the daily prices are in the provider's new terms too, but no split is reported yet and no daily price ends a hold
    t.daily.bars = [...old, ...recent].map((date) => ({ date, close: HALF }))
    for (let run = 0; run < 3; run++) {
      expect(await t.collect()).toBe('terms-changed')
      expect(await hold(t)).toBe(true)
    }
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await hold(t)).toBe(true)
    expect(t.stored()).toHaveLength(10)

    // the provider reports the split in guard 3's daily answer: it is recorded and the stored candles are adjusted once, but the
    // 60-day answer compares none of the days that differed: the hold stays and nothing is stored
    t.daily.splits = [{ date: '2026-10-20', numerator: 2, denominator: 1 }]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(t.recorder.calls.filter((c) => c.length > 0)).toEqual([[{ date: '2026-10-20', numerator: 2, denominator: 1 }]])
    expect(await hold(t)).toBe(true)
    expect(new Set(t.closes())).toEqual(new Set([HALF]))
    expect(t.stored()).toHaveLength(10)
  })
})
