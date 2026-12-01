import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, setup } from './price-bars-collect-fixture'

// Nothing compared is no evidence: a hold is released only by a comparison that was made.
const WHOLE = 200_000n
const FIRST = 150_000n // the first candle of a stored day, at another price than the day's last
const at = (date: string, i: number, close: bigint, over: Partial<IntradayBar> = {}): IntradayBar => candle(date, i, { open: close, high: close, low: close, close, ...over })
const day = (date: string, n: number, close: bigint, over: Partial<IntradayBar> = {}) => Array.from({ length: n }, (_, i) => at(date, i, close, over))
const OLD = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
const EVIDENCE = { compared: 20, differed: 20, factorPpm: 500_000, through: null }

// a held ticker with stored candles 70 trading days old and no answer yet
async function heldOld() {
  const t = setup()
  t.seed(OLD.flatMap((d) => [at(d, 0, FIRST), at(d, 12, WHOLE)]))
  await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
  return t
}
type T = Awaited<ReturnType<typeof heldOld>>
const isHeld = async (t: T) => (await t.f.priceBarRepo.tickers.get(TICKER))?.held

describe('collectBars, stored closes of 0 are not a comparison', () => {
  test('a held ticker whose overlapping stored closes are all 0 is not released: nothing is compared, and no daily price is asked for', async () => {
    const t = setup()
    t.seed([at('2026-12-14', 0, 0n), at('2026-12-14', 1, 0n)])
    await t.f.priceBarRepo.tickers.hold(TICKER, EVIDENCE)
    t.intraday.bars = [...day('2026-12-14', 3, WHOLE), at('2026-12-15', 0, WHOLE)]
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.daily.calls).toEqual([])
    expect(t.closes()).toEqual([0n, 0n])
  })
})

describe('collectBars, an answer with nothing to compare does not release a hold', () => {
  test('an answer with only today\'s candles: terms-changed, still held, nothing stored; the next call, whose answer overlaps the stored candles and agrees, releases', async () => {
    const t = await heldOld()
    t.intraday.bars = day('2026-12-16', 3, WHOLE)
    expect(await t.collect('30m', '60d')).toBe('terms-changed')
    expect(await isHeld(t)).toBe(true)
    expect(t.stored()).toHaveLength(10)

    t.intraday.bars = [...OLD.flatMap((d) => [at(d, 0, FIRST), at(d, 12, WHOLE)]), ...day('2026-12-15', 13, WHOLE), ...day('2026-12-16', 3, WHOLE)]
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
})
