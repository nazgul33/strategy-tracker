import { describe, expect, test } from 'bun:test'
import { barState } from '../src/wire/price-bars-notice'
import { HALF, TICKER, dayAfter, nyInstant, sequence, type Sequence } from './price-bars-seq-fixture'

// "Start again" and then the provider reports the split: the candles fetched after the restart are in the provider's terms of
// that day, which already had the split in them, so recording the split later must not adjust them a second time.
const S = '2027-01-13'
const heldNow = async (t: Sequence) => (await t.state())?.held === true

describe('the provider adjusts before 04:33 on S and never reports the split until S+4', () => {
  test('the ticker is held from the first run on S, started again on S+2 and refetched; the split reported on S+4 leaves every candle as the provider served it', async () => {
    const t = await sequence({ split: S, adjustAt: nyInstant(S, '04:00') })
    await t.runDays(dayAfter(S, -6), dayAfter(S, -1))
    expect(await t.runDay(S, ['04:33'])).toEqual(['terms-changed'])
    expect(await heldNow(t)).toBe(true)
    await t.runDays(S, dayAfter(S, 1))
    expect(await t.runDay(dayAfter(S, 2), ['04:33', '08:03', '10:03'])).toEqual(['terms-changed', 'terms-changed', 'terms-changed'])

    // the owner presses "Start again" at 10:03 on S+2: everything is deleted, the next run fetches again in the provider's present terms
    expect(await t.restart(dayAfter(S, 2))).toBe('restarted')
    expect(t.rows()).toHaveLength(0)
    expect(await t.runAt(dayAfter(S, 2), '16:33')).toBe('stored')
    expect(await heldNow(t)).toBe(false)
    expect(new Set(t.rows().map((r) => r.close))).toEqual(new Set([HALF]))
    expect(new Set(t.rows('1h').map((r) => r.close))).toEqual(new Set([HALF]))
    const [thirty, hourly] = [t.rows().length, t.rows('1h').length]
    expect(thirty).toBeGreaterThan(150)
    expect(hourly).toBeGreaterThan(70)
    await t.runDays(dayAfter(S, 3), dayAfter(S, 3))

    // S+4: the provider reports the split in its 5-day answer
    t.provider.reports = true
    t.warnings.length = 0
    expect(await t.runAt(dayAfter(S, 4), '04:33')).toBe('stored')
    expect(t.bars.priceSplits).toMatchObject([{ ticker: TICKER, effectiveOn: S, numerator: 2, denominator: 1, source: 'provider' }])
    expect(new Set(t.rows().map((r) => r.close))).toEqual(new Set([HALF]))
    expect(new Set(t.rows('1h').map((r) => r.close))).toEqual(new Set([HALF]))
    expect(t.rows().length).toBeGreaterThanOrEqual(thirty)
    expect(t.rows('1h')).toHaveLength(hourly)
    expect(await heldNow(t)).toBe(false)
    const row = (await t.bars.priceBarRepo.status()).find((r) => r.ticker === TICKER)!
    expect(barState(row, dayAfter(t.today(), -1), 'stored', true)).not.toBe('terms-changed')
    expect(t.warnings.filter((w) => w.includes('not applied'))).toEqual([
      `[price-bars] split of ${S} not applied to ${TICKER}'s candles: they were fetched after it was started again on ${dayAfter(S, 2)}`,
    ])
    // the next runs find nothing to hold
    expect(await t.runDay(dayAfter(S, 4), ['08:03', '16:33'])).toEqual(['stored', 'stored'])
    expect(new Set(t.rows().map((r) => r.close))).toEqual(new Set([HALF]))
  })
})
