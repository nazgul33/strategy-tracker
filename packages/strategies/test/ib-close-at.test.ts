import { describe, test, expect } from 'bun:test'
import { ibCloseAt } from '@st/strategies/infinite-buying'
import type { IbPriceSplit } from '@st/strategies/infinite-buying'

const split = (denied = false, adjusted = true): IbPriceSplit => ({ effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1, adjusted, denied })

describe('ib close at a morning', () => {
  test('a close with no recorded split is read as stored', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [], '2026-12-08')).toBe(50_000n)
  })
  test('a morning before the split sees the close in its own basis', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [split()], '2026-12-08')).toBe(100_000n)
  })
  test('a morning on or after the split sees the close as stored', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [split()], '2026-12-09')).toBe(50_000n)
    expect(ibCloseAt({ date: '2026-12-09', close: 53_000n }, [split()], '2026-12-10')).toBe(53_000n)
  })
  test('a denied split is read through on every morning, for closes before it only', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [split(true)], '2026-12-10')).toBe(100_000n)
    expect(ibCloseAt({ date: '2026-12-09', close: 53_000n }, [split(true)], '2026-12-10')).toBe(53_000n)
  })
  test('an owner\'s split divides the earlier closes for the mornings from the split day on', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 100_000n }, [split(false, false)], '2026-12-08')).toBe(100_000n)
    expect(ibCloseAt({ date: '2026-12-07', close: 100_000n }, [split(false, false)], '2026-12-09')).toBe(50_000n)
    expect(ibCloseAt({ date: '2026-12-09', close: 53_000n }, [split(false, false)], '2026-12-10')).toBe(53_000n)
  })
  test('a denied owner\'s split converts nothing', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 100_000n }, [split(true, false)], '2026-12-10')).toBe(100_000n)
  })
  test('a denied provider\'s split is read through on the split day itself', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 50_000n }, [split(true)], '2026-12-09')).toBe(100_000n)
    expect(ibCloseAt({ date: '2026-12-08', close: 51_000n }, [split(true)], '2026-12-09')).toBe(102_000n)
  })
  test('a denied owner\'s split divides nothing on the split day itself', () => {
    expect(ibCloseAt({ date: '2026-12-07', close: 100_000n }, [split(true, false)], '2026-12-09')).toBe(100_000n)
    expect(ibCloseAt({ date: '2026-12-08', close: 102_000n }, [split(true, false)], '2026-12-09')).toBe(102_000n)
  })
  test('a close dated after the split day is read as stored, whoever recorded the split and whether or not it is denied', () => {
    const after = { date: '2026-12-10', close: 53_000n }
    for (const adjusted of [true, false]) {
      for (const denied of [false, true]) {
        expect([adjusted, denied, ibCloseAt(after, [split(denied, adjusted)], '2026-12-11')]).toEqual([adjusted, denied, 53_000n])
        expect([adjusted, denied, ibCloseAt(after, [split(denied, adjusted)], '2026-12-14')]).toEqual([adjusted, denied, 53_000n])
      }
    }
  })
  test('a 3-for-2 split converts by the fraction', () => {
    const s: IbPriceSplit = { ...split(), ratioNum: 3, ratioDen: 2 }
    expect(ibCloseAt({ date: '2026-12-07', close: 40_000n }, [s], '2026-12-08')).toBe(60_000n)
    expect(ibCloseAt({ date: '2026-12-07', close: 60_000n }, [{ ...s, adjusted: false }], '2026-12-09')).toBe(40_000n)
  })
  test('a reverse split divides, rounding half up', () => {
    const s: IbPriceSplit = { ...split(), ratioNum: 1, ratioDen: 4 }
    expect(ibCloseAt({ date: '2026-12-07', close: 30_001n }, [s], '2026-12-08')).toBe(7_500n)
    expect(ibCloseAt({ date: '2026-12-07', close: 30_002n }, [s], '2026-12-08')).toBe(7_501n)
  })
  test('two splits combine in one rounding', () => {
    const halve = (effectiveOn: string): IbPriceSplit => ({ effectiveOn, ratioNum: 1, ratioDen: 2, adjusted: true, denied: false })
    const both = [halve('2026-12-09'), halve('2026-12-10')]
    // Halved twice with a rounding each time this would be 50_003n, then 25_002n.
    expect(ibCloseAt({ date: '2026-12-07', close: 100_005n }, both, '2026-12-08')).toBe(25_001n)
    expect(ibCloseAt({ date: '2026-12-07', close: 100_005n }, both, '2026-12-09')).toBe(50_003n)
    expect(ibCloseAt({ date: '2026-12-07', close: 100_005n }, both, '2026-12-10')).toBe(100_005n)
  })
  test('a provider\'s and an owner\'s split each convert by their own rule', () => {
    const provider: IbPriceSplit = { effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1, adjusted: true, denied: false }
    const owner: IbPriceSplit = { effectiveOn: '2026-12-10', ratioNum: 3, ratioDen: 2, adjusted: false, denied: false }
    const stored = { date: '2026-12-07', close: 60_000n }
    expect(ibCloseAt(stored, [provider, owner], '2026-12-08')).toBe(120_000n)
    expect(ibCloseAt(stored, [provider, owner], '2026-12-09')).toBe(60_000n)
    expect(ibCloseAt(stored, [provider, owner], '2026-12-10')).toBe(40_000n)
  })
  test('ibCloseAt throws naming the day for a denominator 0 or 1.5', () => {
    for (const ratioDen of [0, 1.5]) {
      const bad: IbPriceSplit = { ...split(), effectiveOn: '2026-12-08', ratioDen }
      expect(() => ibCloseAt({ date: '2026-12-07', close: 50_000n }, [bad], '2026-12-08')).toThrow('the split of 2026-12-08')
    }
  })
  test('ibCloseAt throws naming the day for a numerator 0 or -2', () => {
    for (const ratioNum of [0, -2]) {
      const bad: IbPriceSplit = { ...split(), effectiveOn: '2026-12-08', ratioNum }
      expect(() => ibCloseAt({ date: '2026-12-07', close: 50_000n }, [bad], '2026-12-08')).toThrow('the split of 2026-12-08')
    }
  })
})
