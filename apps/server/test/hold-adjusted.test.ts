import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { adjustedHoldSplit } from '../src/domain/hold-adjusted'
import type { PriceSplitRow } from '../src/domain/repo-types'

// The hold began at T0, kept 2026-12-11 (a Friday) and has the factor 2 (its candles came back at twice the stored ones). A 1-for-2
// split of 2026-12-15 (two trading days later), recorded after the hold, is the provider's split the stored candles were adjusted by.
const T0 = Date.parse('2026-12-11T20:00:00Z')
const hold = { at: T0, factorPpm: 2_000_000 as number | null, through: '2026-12-11' as ISODate | null }
const split = (over: Partial<PriceSplitRow> = {}): PriceSplitRow => ({
  ticker: 'AAA', effectiveOn: '2026-12-15', numerator: 1, denominator: 2, source: 'provider', recordedAt: '2026-12-11 20:00:01', recordedAtMs: T0 + 1000, ...over,
})

describe('adjustedHoldSplit, the split that ends a hold whose days no answer compares', () => {
  test('a provider split of the factor, one to five trading days after the day kept and recorded after the hold, is returned', () => {
    const s = split()
    expect(adjustedHoldSplit(hold, null, [s])).toBe(s)
  })

  test('a split on the next trading day after the day kept (a Monday after a Friday) is returned', () => {
    const s = split({ effectiveOn: '2026-12-14' })
    expect(adjustedHoldSplit(hold, null, [s])).toBe(s)
  })

  test('the oldest of the splits that fit is returned', () => {
    const older = split({ effectiveOn: '2026-12-14' })
    expect(adjustedHoldSplit(hold, null, [split({ effectiveOn: '2026-12-16' }), older])).toBe(older)
  })

  test('a split that does not fit is passed over for the next one', () => {
    const fits = split({ effectiveOn: '2026-12-16' })
    expect(adjustedHoldSplit(hold, null, [split({ effectiveOn: '2026-12-14', numerator: 2, denominator: 1 }), fits])).toBe(fits)
  })

  test('a Start again before the split\'s day (the candles then were fetched after it) does not skip it', () => {
    const s = split()
    expect(adjustedHoldSplit(hold, '2026-12-12', [s])).toBe(s)
  })

  test('a factor within 2% of the ratio fits', () => {
    const s = split()
    expect(adjustedHoldSplit({ ...hold, factorPpm: 1_970_000 }, null, [s])).toBe(s)
  })

  test('answers null for an owner\'s row', () => {
    expect(adjustedHoldSplit(hold, null, [split({ source: 'owner' })])).toBeNull()
  })

  test('answers null for the inverse ratio (a lagging hold: the provider has not followed the split)', () => {
    expect(adjustedHoldSplit(hold, null, [split({ numerator: 2, denominator: 1 })])).toBeNull()
  })

  test('answers null for a factor more than 2% from the ratio', () => {
    expect(adjustedHoldSplit({ ...hold, factorPpm: 1_900_000 }, null, [split()])).toBeNull()
  })

  test('answers null for a row recorded in the hold\'s own instant, before it, or with no recorded time', () => {
    expect(adjustedHoldSplit(hold, null, [split({ recordedAtMs: T0 })])).toBeNull()
    expect(adjustedHoldSplit(hold, null, [split({ recordedAtMs: T0 - 1 })])).toBeNull()
    const { recordedAtMs: _none, ...bare } = split()
    expect(adjustedHoldSplit(hold, null, [bare])).toBeNull()
  })

  test('answers null for a split on the day kept, and for one six trading days after it', () => {
    expect(adjustedHoldSplit(hold, null, [split({ effectiveOn: '2026-12-11' })])).toBeNull()
    expect(adjustedHoldSplit(hold, null, [split({ effectiveOn: '2026-12-21' })])).toBeNull()
  })

  test('answers null for a split before the day kept', () => {
    expect(adjustedHoldSplit(hold, null, [split({ effectiveOn: '2026-12-10' })])).toBeNull()
  })

  test('answers null when a Start again fell on the split\'s day or after it (nothing was adjusted)', () => {
    expect(adjustedHoldSplit(hold, '2026-12-15', [split()])).toBeNull()
    expect(adjustedHoldSplit(hold, '2026-12-16', [split()])).toBeNull()
  })

  test('answers null for a hold with no factor or no day kept', () => {
    expect(adjustedHoldSplit({ ...hold, factorPpm: null }, null, [split()])).toBeNull()
    expect(adjustedHoldSplit({ ...hold, through: null }, null, [split()])).toBeNull()
  })

  test('answers null for no splits', () => {
    expect(adjustedHoldSplit(hold, null, [])).toBeNull()
  })
})
