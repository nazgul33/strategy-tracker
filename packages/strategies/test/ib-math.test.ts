import { describe, test, expect } from 'bun:test'
import {
  cmpFrac, defaultIbSettings, formatT, ibT, reverseExitAbove, reverseStarPrice, splitBand, starPpm, starPrice,
} from '@st/strategies/infinite-buying'

describe('ib math', () => {
  test('T from the holding (D8): 100 shares at 20.00, pool 10,000, 40 splits', () => {
    const t = ibT(100, 200_000n, 1_000_000, 40)
    expect(cmpFrac(t, 8)).toBe(0)
    expect(formatT(t)).toBe('8.000')
  })
  test('T is capped at N', () => {
    expect(formatT(ibT(250, 100_000n, 200_000, 20))).toBe('20.000')
  })
  test('T is 0 with nothing held', () => {
    expect(ibT(0, 0n, 200_000, 20)).toEqual({ num: 0n, den: 1n })
    expect(formatT(ibT(0, 0n, 200_000, 20))).toBe('0.000')
  })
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
  test('default settings follow the ticker', () => {
    expect(defaultIbSettings(' soxl ', 1_000_000)).toMatchObject({ splits: 40, volatilityPpm: 200_000, takeProfitPpm: 200_000, takeProfitType: 'normal', compounding: false, ladderMaxRows: 30 })
    expect(defaultIbSettings('TQQQ', 1_000_000)).toMatchObject({ volatilityPpm: 150_000, takeProfitPpm: 150_000, acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000 })
  })
})
