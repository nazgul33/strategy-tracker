import { describe, test, expect } from 'bun:test'
import { ibCloseAt, splitBand } from '@st/strategies/infinite-buying'
import type { IbPriceSplit } from '@st/strategies/infinite-buying'

const split = (denied = false, adjusted = true): IbPriceSplit => ({ effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1, adjusted, denied })

const owner = (denied = false) => split(denied, false)
const halve = (effectiveOn: string): IbPriceSplit => ({ effectiveOn, ratioNum: 1, ratioDen: 2, adjusted: true, denied: false })
const HALVES = [halve('2026-12-09'), halve('2026-12-10')]
// a provider's 2-for-1 and then an owner's 3-for-2
const MIXED: IbPriceSplit[] = [split(), { effectiveOn: '2026-12-10', ratioNum: 3, ratioDen: 2, adjusted: false, denied: false }]
const ratio = (ratioNum: number, ratioDen: number, adjusted = true): IbPriceSplit => ({ ...split(false, adjusted), ratioNum, ratioDen })

describe('split bands', () => {
  test('+-15% of a whole ratio either way', () => {
    expect(splitBand(100_000n, 50_000n)).toEqual({ ratioNum: 2, ratioDen: 1 })
    expect(splitBand(100_000n, 57_500n)).toEqual({ ratioNum: 2, ratioDen: 1 })
    expect(splitBand(100_000n, 57_600n)).toBeNull()
    expect(splitBand(100_000n, 42_400n)).toBeNull()
    expect(splitBand(100_000n, 400_000n)).toEqual({ ratioNum: 1, ratioDen: 4 })
    expect(splitBand(100_000n, 170_000n)).toEqual({ ratioNum: 1, ratioDen: 2 })
    expect(splitBand(100_000n, 169_900n)).toBeNull()
    expect(splitBand(100_000n, 105_000n)).toBeNull()
  })
})

describe('ib close at a morning', () => {
  test('a stored close is read in the share basis of the morning, through the splits recorded for the ticker', () => {
    // case, close date, close, splits, morning, expected
    const cases: [string, string, bigint, IbPriceSplit[], string, bigint][] = [
      ['no recorded split', '2026-12-07', 50_000n, [], '2026-12-08', 50_000n],
      ['a morning before the split', '2026-12-07', 50_000n, [split()], '2026-12-08', 100_000n],
      ['the morning of the split', '2026-12-07', 50_000n, [split()], '2026-12-09', 50_000n],
      ['a close dated the split day', '2026-12-09', 53_000n, [split()], '2026-12-10', 53_000n],
      ['denied: read through', '2026-12-07', 50_000n, [split(true)], '2026-12-10', 100_000n],
      ['denied: not a close dated the split day', '2026-12-09', 53_000n, [split(true)], '2026-12-10', 53_000n],
      ['denied: read through on the split day itself', '2026-12-07', 50_000n, [split(true)], '2026-12-09', 100_000n],
      ["an owner's, a morning before", '2026-12-07', 100_000n, [owner()], '2026-12-08', 100_000n],
      ["an owner's, from the split day on", '2026-12-07', 100_000n, [owner()], '2026-12-09', 50_000n],
      ["an owner's, a close dated the split day", '2026-12-09', 53_000n, [owner()], '2026-12-10', 53_000n],
      ["a denied owner's on the split day", '2026-12-07', 100_000n, [owner(true)], '2026-12-09', 100_000n],
      ["a denied owner's after it", '2026-12-07', 100_000n, [owner(true)], '2026-12-10', 100_000n],
      ['3-for-2', '2026-12-07', 40_000n, [ratio(3, 2)], '2026-12-08', 60_000n],
      ["an owner's 3-for-2", '2026-12-07', 60_000n, [ratio(3, 2, false)], '2026-12-09', 40_000n],
      ['1-for-4, rounded down', '2026-12-07', 30_001n, [ratio(1, 4)], '2026-12-08', 7_500n],
      ['1-for-4, rounded half up', '2026-12-07', 30_002n, [ratio(1, 4)], '2026-12-08', 7_501n],
      // halved twice with a rounding each time this would be 50_003n, then 25_002n
      ['two splits, one rounding', '2026-12-07', 100_005n, HALVES, '2026-12-08', 25_001n],
      ['between two splits', '2026-12-07', 100_005n, HALVES, '2026-12-09', 50_003n],
      ['after both', '2026-12-07', 100_005n, HALVES, '2026-12-10', 100_005n],
      ["a provider's and an owner's, before both", '2026-12-07', 60_000n, MIXED, '2026-12-08', 120_000n],
      ["a provider's and an owner's, between", '2026-12-07', 60_000n, MIXED, '2026-12-09', 60_000n],
      ["a provider's and an owner's, after both", '2026-12-07', 60_000n, MIXED, '2026-12-10', 40_000n],
    ]
    expect(cases.map(([name, date, close, splits, morning]) => [name, ibCloseAt({ date, close }, splits, morning)]))
      .toEqual(cases.map(([name, , , , , want]) => [name, want]))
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
  test('a ratio part of 0, 1.5 or -2 throws, naming the day', () => {
    for (const part of [{ ratioDen: 0 }, { ratioDen: 1.5 }, { ratioNum: 0 }, { ratioNum: -2 }]) {
      const bad: IbPriceSplit = { ...split(), effectiveOn: '2026-12-08', ...part }
      expect(() => ibCloseAt({ date: '2026-12-07', close: 50_000n }, [bad], '2026-12-08')).toThrow('the split of 2026-12-08')
    }
  })
})
