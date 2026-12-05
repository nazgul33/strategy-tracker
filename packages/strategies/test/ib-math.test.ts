import { describe, test, expect } from 'bun:test'
import {
  defaultIbSettings, formatT, reverseExitAbove, reverseStarPrice, splitBand, splitFraction, starPpm, starPrice,
} from '@st/strategies/infinite-buying'

describe('ib math', () => {
  test('formatT rounds half up to 3 decimals', () => {
    expect(formatT({ num: 1n, den: 3n })).toBe('0.333')
    expect(formatT({ num: 2n, den: 3n })).toBe('0.667')
    expect(formatT({ num: 1n, den: 2000n })).toBe('0.001')
    expect(formatT({ num: 1n, den: 4000n })).toBe('0.000')
  })
  test('star price: the author\'s SOXL example and three table rows', () => {
    expect(starPrice(383_000n, { num: 86n, den: 10n }, 20, 200_000)).toBe(393_700n)
    expect(starPrice(608_600n, { num: 1n, den: 1n }, 20, 200_000)).toBe(718_100n)
    expect(starPrice(658_800n, { num: 3281n, den: 100n }, 40, 150_000)).toBe(595_500n)
    expect(starPrice(397_100n, { num: 7247n, den: 1000n }, 20, 150_000)).toBe(413_500n)
  })
  test('star % is +c at T 0, 0 at N/2, -c at N, for 20, 30 and 40', () => {
    for (const n of [20, 30, 40] as const) {
      expect(starPpm({ num: 0n, den: 1n }, n, 200_000)).toBe(200_000)
      expect(starPpm({ num: BigInt(n / 2), den: 1n }, n, 200_000)).toBe(0)
      expect(starPpm({ num: BigInt(n), den: 1n }, n, 200_000)).toBe(-200_000)
    }
    expect(starPpm({ num: 1n, den: 1n }, 30, 200_000)).toBe(186_667)
  })
  test('reverse star price: mean of the closes, nearest cent', () => {
    expect(reverseStarPrice([486_200n, 486_200n, 486_200n, 486_200n, 486_200n])).toBe(486_200n)
    expect(reverseStarPrice([100_000n, 100_100n])).toBe(100_100n)
    expect(() => reverseStarPrice([])).toThrow(RangeError)
  })
  test('reverse exit threshold is avg x (1 - c), exact', () => {
    expect(reverseExitAbove(100_000n, 150_000)).toEqual({ num: 85_000_000_000n, den: 1_000_000n })
  })
  test('split bands: +-15% of a whole ratio either way', () => {
    expect(splitBand(100_000n, 50_000n)).toEqual({ ratioNum: 2, ratioDen: 1 })
    expect(splitBand(100_000n, 57_500n)).toEqual({ ratioNum: 2, ratioDen: 1 })
    expect(splitBand(100_000n, 57_600n)).toBeNull()
    expect(splitBand(100_000n, 42_400n)).toBeNull()
    expect(splitBand(100_000n, 400_000n)).toEqual({ ratioNum: 1, ratioDen: 4 })
    expect(splitBand(100_000n, 170_000n)).toEqual({ ratioNum: 1, ratioDen: 2 })
    expect(splitBand(100_000n, 169_900n)).toBeNull()
    expect(splitBand(100_000n, 105_000n)).toBeNull()
  })
  test.each([[3, 2], [2, 3], [5, 4], [4, 5], [5, 2], [2, 5]])('splitFraction %i-for-%i matches at ±1.9%% and not at ±2.1%%', (n, d) => {
    const centre = (1_200_000n * BigInt(d)) / BigInt(n)
    expect(splitFraction(1_200_000n, (centre * 1019n) / 1000n)).toEqual({ ratioNum: n, ratioDen: d })
    expect(splitFraction(1_200_000n, (centre * 981n) / 1000n)).toEqual({ ratioNum: n, ratioDen: d })
    expect(splitFraction(1_200_000n, (centre * 1021n) / 1000n)).toBeNull()
    expect(splitFraction(1_200_000n, (centre * 979n) / 1000n)).toBeNull()
  })
  test('a whole-band move or a price of 0 answers null', () => {
    expect(splitFraction(1_000_000n, 500_000n)).toBeNull()
    expect(splitFraction(1_000_000n, 3_000_000n)).toBeNull()
    expect(splitFraction(0n, 1n)).toBeNull()
    expect(splitFraction(1n, 0n)).toBeNull()
  })
  test('default settings follow the ticker', () => {
    expect(defaultIbSettings(' soxl ', 1_000_000)).toMatchObject({ splits: 40, volatilityPpm: 200_000, takeProfitPpm: 200_000, takeProfitType: 'normal', compounding: false, ladderMaxRows: 30 })
    expect(defaultIbSettings('TQQQ', 1_000_000)).toMatchObject({ volatilityPpm: 150_000, takeProfitPpm: 150_000, acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000 })
  })
})
