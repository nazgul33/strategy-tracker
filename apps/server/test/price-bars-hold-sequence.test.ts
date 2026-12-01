import { describe, expect, test } from 'bun:test'
import { barState } from '../src/wire/price-bars-notice'
import { HALF, TICKER, WHOLE, dayAfter, nyInstant, sequence, type Sequence } from './price-bars-seq-fixture'

// The review's sequences of a change of terms that the provider applies to its past candles and never reports (a 2-for-1 split
// dated S), run by run through the real job and the real collector: the candles before S must never end up beside the candles
// since in two sets of terms with nobody told, and nothing ends the hold but evidence about the days that differed.
const S = '2027-01-13'
const before = dayAfter(S, -1)

const closes = (t: Sequence, size: '30m' | '1h' = '30m') => new Set(t.rows(size).map((r) => r.close))
const heldNow = async (t: Sequence) => (await t.state())?.held === true
async function stateOf(t: Sequence) {
  const row = (await t.bars.priceBarRepo.status()).find((r) => r.ticker === TICKER)!
  return barState(row, dayAfter(t.today(), -1), undefined, true)
}

describe('the provider adjusts its past candles on S+2, after the runs of the morning', () => {
  test('(a) the 16:33 run of S+2 holds the ticker though half of its 52 compared candles agree, and it stays held until the split is reported', async () => {
    const t = await sequence({ split: S, adjustAt: nyInstant(dayAfter(S, 2), '11:00') })
    await t.runDays(dayAfter(S, -6), dayAfter(S, 1))
    expect(await heldNow(t)).toBe(false)
    expect(closes(t)).toEqual(new Set([WHOLE, HALF]))
    const count = t.rows().length

    expect(await t.runDay(dayAfter(S, 2), ['04:33', '08:03', '10:03'])).toEqual(['stored', 'stored', 'stored'])
    expect(await t.runAt(dayAfter(S, 2), '16:33')).toBe('terms-changed')
    expect(await heldNow(t)).toBe(true)
    expect(await stateOf(t)).toBe('terms-changed')
    expect((await t.state())!.heldThrough).toBe(before)
    const hold = (await t.bars.priceBarRepo.status()).find((r) => r.ticker === TICKER)!.hold
    expect(hold).toMatchObject({ compared: 26, differed: 26, factorPpm: 500_000 })
    expect(t.sent.at(-1)).toContain(`Price candles for ${TICKER} are not being stored`)
    expect(t.warnings.some((w) => w.includes('revised'))).toBe(false)

    const stored = t.rows().length
    expect(stored).toBeGreaterThan(count)
    await t.runDays(dayAfter(S, 3), dayAfter(S, 9))
    expect(await heldNow(t)).toBe(true)
    expect(t.rows()).toHaveLength(stored)

    // the provider reports the split: the stored candles before S are put into its terms and the collecting goes on
    t.provider.reports = true
    await t.runDay(dayAfter(S, 10), ['04:33'])
    expect(await heldNow(t)).toBe(true)
    expect(await t.runAt(dayAfter(S, 10), '08:03')).toBe('stored')
    expect(await heldNow(t)).toBe(false)
    expect(closes(t)).toEqual(new Set([HALF]))
    expect(closes(t, '1h')).toEqual(new Set([HALF]))
    expect(t.bars.priceSplits).toMatchObject([{ ticker: TICKER, effectiveOn: S, numerator: 2, denominator: 1, source: 'provider' }])
  })
})

describe('the provider adjusts its past candles on S, at 11:00, after the 10:03 run stored one candle of S', () => {
  test('(b) and (c) the 5-day answers of the days after cannot end the hold, and neither can the 60-day ones: the ticker is still held at S+30 and S+70; the split\'s report records it and ends nothing, and "Start again" does', async () => {
    const t = await sequence({ split: S, adjustAt: nyInstant(S, '11:00') })
    await t.runDays(dayAfter(S, -6), dayAfter(S, -1))
    expect(await t.runDay(S, ['04:33', '08:03', '10:03'])).toEqual(['stored', 'stored', 'stored'])
    expect(await t.runAt(S, '16:33')).toBe('terms-changed')
    expect(t.rows().filter((r) => r.tradeDate >= S)).toHaveLength(1)
    const stored = t.rows().length
    const oldTerms = t.rows().filter((r) => r.tradeDate < S)
    expect(oldTerms.every((r) => r.close === WHOLE)).toBe(true)

    // S+1 .. S+3: the answers still hold candles of the days that differed
    await t.runDays(dayAfter(S, 1), dayAfter(S, 3))
    // S+4 04:33: the 5-day answer overlaps only the candle of S, which agrees: no evidence about the days before S
    t.provider.calls.length = 0
    expect(await t.runDay(dayAfter(S, 4), ['04:33'])).toEqual(['terms-changed'])
    expect(t.provider.calls).toEqual(['30m 5d'])
    expect(await heldNow(t)).toBe(true)
    expect((await t.state())!.heldThrough).toBe(before)
    expect(t.rows()).toHaveLength(stored)
    // and the 60-day answer of 08:03 holds it again
    expect(await t.runDay(dayAfter(S, 4), ['08:03', '16:33'])).toEqual(['terms-changed', 'terms-changed'])
    expect(t.rows()).toHaveLength(stored)

    // no day of the next 30 trading days releases it (S+30: the answer compares hundreds of candles, none of them new)
    await t.runDays(dayAfter(S, 5), dayAfter(S, 29), ['04:33', '08:03', '16:33'])
    for (const d of [dayAfter(S, 30), dayAfter(S, 70)]) {
      await t.runDays(dayAfter(d, -1), d, ['04:33', '08:03', '16:33'])
      expect(await heldNow(t)).toBe(true)
      expect(await stateOf(t)).toBe('terms-changed')
      expect(t.sent.at(-1)).toContain(`Price candles for ${TICKER} are not being stored`)
      expect(t.rows()).toHaveLength(stored)
      expect(t.warnings.some((w) => w.includes('revised'))).toBe(false)
      if (d === dayAfter(S, 30)) await t.runDays(dayAfter(d, 1), dayAfter(S, 69), ['08:03'])
    }

    // the provider reports the split: it is recorded and the stored candles are put into its terms, but no 60-day answer holds a
    // candle of the days that differed and no price but a candle's judges a hold: nothing is stored and the ticker stays held
    t.provider.reports = true
    expect(await t.runDay(dayAfter(S, 71), ['04:33', '08:03'])).toEqual(['terms-changed', 'terms-changed'])
    expect(await heldNow(t)).toBe(true)
    expect(t.bars.priceSplits).toMatchObject([{ ticker: TICKER, effectiveOn: S, numerator: 2, denominator: 1, source: 'provider' }])
    expect(closes(t)).toEqual(new Set([HALF]))
    expect(closes(t, '1h')).toEqual(new Set([HALF]))
    expect(t.rows()).toHaveLength(stored)

    // the owner's "Start again" is the way out: the candles are fetched again in the provider's terms, one set of terms is left
    expect(await t.restart(dayAfter(S, 71))).toBe('restarted')
    expect(await t.runAt(dayAfter(S, 71), '16:33')).toBe('stored')
    expect(await heldNow(t)).toBe(false)
    expect(closes(t)).toEqual(new Set([HALF]))
    expect(closes(t, '1h')).toEqual(new Set([HALF]))
    expect(t.rows().length).toBeGreaterThan(stored)
  })
})
