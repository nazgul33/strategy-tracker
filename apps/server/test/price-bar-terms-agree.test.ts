import { describe, expect, test } from 'bun:test'
import { agreement, calendarShown, termsAgree, within } from '../src/market/price-bar-terms'

const m = <K extends number | string>(...entries: [K, bigint][]) => new Map<K, bigint>(entries)

describe('within', () => {
  const TWO_PERCENT = 20_000n

  test('exactly 2% is within, a millionth more is not, either direction', () => {
    expect(within(102_000n, 100_000n, TWO_PERCENT)).toBe(true)
    expect(within(98_000n, 100_000n, TWO_PERCENT)).toBe(true)
    expect(within(102_001n, 100_000n, TWO_PERCENT)).toBe(false)
    expect(within(97_999n, 100_000n, TWO_PERCENT)).toBe(false)
    expect(within(100_000n, 100_000n, TWO_PERCENT)).toBe(true)
  })

  test('a millionth is of b: the ppm scale does not depend on a', () => {
    expect(within(1_020_000n, 1_000_000n, 20_000n)).toBe(true)
    expect(within(1_020_001n, 1_000_000n, 20_000n)).toBe(false)
    expect(within(500_000n, 1_000_000n, 500_000n)).toBe(true)
  })

  test('a zero: 0 is within 0 only of 0', () => {
    expect(within(0n, 0n, TWO_PERCENT)).toBe(true)
    expect(within(1n, 0n, TWO_PERCENT)).toBe(false)
    expect(within(0n, 100_000n, TWO_PERCENT)).toBe(false)
  })
})

describe('agreement and termsAgree', () => {
  test('nothing compared is not agreement', () => {
    const a = agreement(m(), m())
    expect(a).toEqual({ compared: 0, agreed: 0 })
    expect(termsAgree(a)).toBe(false)
    // entries on one side only are not compared either
    expect(agreement(m([1, 100_000n]), m([2, 100_000n]))).toEqual({ compared: 0, agreed: 0 })
  })

  test('one of one agrees; a candle within 2% agrees and one 2% and a millionth away does not', () => {
    const one = (fetched: bigint) => agreement(m([1, 100_000n]), m([1, fetched]))
    expect(one(100_000n)).toEqual({ compared: 1, agreed: 1 })
    expect(termsAgree(one(100_000n))).toBe(true)
    expect(one(102_000n)).toEqual({ compared: 1, agreed: 1 })
    expect(one(98_000n)).toEqual({ compared: 1, agreed: 1 })
    expect(one(102_001n)).toEqual({ compared: 1, agreed: 0 })
    expect(one(97_999n)).toEqual({ compared: 1, agreed: 0 })
    expect(termsAgree(one(50_000n))).toBe(false)
  })

  test('two of four is not agreement, three of four is', () => {
    const stored = m([1, 100_000n], [2, 100_000n], [3, 100_000n], [4, 100_000n])
    const half = agreement(stored, m([1, 100_000n], [2, 100_000n], [3, 80_000n], [4, 80_000n]))
    expect(half).toEqual({ compared: 4, agreed: 2 })
    expect(termsAgree(half)).toBe(false)
    const most = agreement(stored, m([1, 100_000n], [2, 100_000n], [3, 100_000n], [4, 80_000n]))
    expect(most).toEqual({ compared: 4, agreed: 3 })
    expect(termsAgree(most)).toBe(true)
  })

  test('a stored value of 0 or less is not compared', () => {
    expect(agreement(m([1, 0n], [2, -5n], [3, 100_000n]), m([1, 0n], [2, -5n], [3, 100_000n]))).toEqual({ compared: 1, agreed: 1 })
    expect(agreement(m([1, 0n]), m([1, 100_000n]))).toEqual({ compared: 0, agreed: 0 })
  })

  test('works over string keys', () => {
    expect(agreement(m(['2026-12-14', 100_000n]), m(['2026-12-14', 101_000n]))).toEqual({ compared: 1, agreed: 1 })
  })
})

describe('calendarShown', () => {
  const day = (key: number): string => (key < 10 ? '2026-12-10' : key < 20 ? '2026-12-11' : key < 30 ? '2026-12-14' : '2026-12-15')
  const TWO_FOR_ONE = { effectiveOn: '2026-12-14', numerator: 2, denominator: 1 }
  const FIVE_FOR_FOUR = { effectiveOn: '2026-12-14', numerator: 5, denominator: 4 }
  const TWENTY_ONE_FOR_TWENTY = { effectiveOn: '2026-12-14', numerator: 21, denominator: 20 }

  test('a 2-for-1 entry with every earlier candle at half: all match, the factor is 500000 and the day is the newest matching one', () => {
    const stored = m([1, 200_000n], [2, 200_000n], [11, 200_000n], [12, 200_000n])
    const fetched = m([1, 100_000n], [2, 100_000n], [11, 100_000n], [12, 100_000n])
    expect(calendarShown(stored, fetched, day, TWO_FOR_ONE)).toEqual({ compared: 4, matched: 4, factorPpm: 500_000, through: '2026-12-11' })
  })

  test('candles on and after the entry\'s day are not compared', () => {
    const stored = m([1, 200_000n], [21, 200_000n], [31, 200_000n])
    const fetched = m([1, 100_000n], [21, 999_999n], [31, 999_999n])
    expect(calendarShown(stored, fetched, day, TWO_FOR_ONE)).toEqual({ compared: 1, matched: 1, factorPpm: 500_000, through: '2026-12-10' })
  })

  test('a candle 1% from the expected value matches and one 1.1% away does not', () => {
    const stored = m([1, 200_000n], [2, 200_000n], [3, 200_000n], [4, 200_000n])
    const fetched = m([1, 101_000n], [2, 99_000n], [3, 101_100n], [4, 98_900n])
    const s = calendarShown(stored, fetched, day, TWO_FOR_ONE)
    expect(s.compared).toBe(4)
    expect(s.matched).toBe(2)
  })

  test('the 1% is of the expected value, in integer arithmetic: a 5-for-4 entry (expected 0.8 of stored)', () => {
    const stored = m([1, 100_000n], [2, 100_000n], [3, 100_000n], [4, 100_000n])
    // expected 80000: 80800 is exactly 1% away, 80801 is not; 79200 is exactly 1% away, 79199 is not
    const fetched = m([1, 80_800n], [2, 80_801n], [3, 79_200n], [4, 79_199n])
    expect(calendarShown(stored, fetched, day, FIVE_FOR_FOUR)).toMatchObject({ compared: 4, matched: 2 })
  })

  test('unchanged candles do not match a 21-for-20 entry', () => {
    const stored = m([1, 100_000n], [2, 100_000n])
    const fetched = m([1, 100_000n], [2, 100_000n])
    // expected 95238: 100000 is 5% away
    expect(calendarShown(stored, fetched, day, TWENTY_ONE_FOR_TWENTY)).toEqual({ compared: 2, matched: 0, factorPpm: null, through: null })
  })

  test('a 5-for-4 entry with candles at 0.8 matches', () => {
    const stored = m([1, 100_000n], [2, 100_000n])
    const fetched = m([1, 80_000n], [2, 80_000n])
    expect(calendarShown(stored, fetched, day, FIVE_FOR_FOUR)).toEqual({ compared: 2, matched: 2, factorPpm: 800_000, through: '2026-12-10' })
  })

  test('a reverse split (1-for-5, denominator over numerator) expects five times the stored close', () => {
    const stored = m([1, 20_000n])
    expect(calendarShown(stored, m([1, 100_000n]), day, { effectiveOn: '2026-12-14', numerator: 1, denominator: 5 })).toMatchObject({ compared: 1, matched: 1, factorPpm: 5_000_000 })
  })

  test('the factor is the median of the matching candles, the lower middle one of an even count, and through is the newest matching day', () => {
    const stored = m([1, 100_000n], [2, 100_000n], [11, 100_000n], [12, 100_000n], [13, 100_000n])
    // matching: 80000 (key 1), 80500 (key 2), 79500 (key 11); 100000 (key 12) and 90000 (key 13) do not
    const fetched = m([1, 80_000n], [2, 80_500n], [11, 79_500n], [12, 100_000n], [13, 90_000n])
    expect(calendarShown(stored, fetched, day, FIVE_FOR_FOUR)).toEqual({ compared: 5, matched: 3, factorPpm: 800_000, through: '2026-12-11' })
    const even = calendarShown(m([1, 100_000n], [2, 100_000n]), m([1, 79_500n], [2, 80_500n]), day, FIVE_FOR_FOUR)
    expect(even.factorPpm).toBe(795_000)
  })

  test('a stored close of 0 is not compared; candles with no fetched side are not compared', () => {
    const stored = m([1, 0n], [2, 100_000n], [3, 100_000n])
    const fetched = m([1, 0n], [2, 80_000n])
    expect(calendarShown(stored, fetched, day, FIVE_FOR_FOUR)).toEqual({ compared: 1, matched: 1, factorPpm: 800_000, through: '2026-12-10' })
    expect(calendarShown(m<number>(), m<number>(), day, FIVE_FOR_FOUR)).toEqual({ compared: 0, matched: 0, factorPpm: null, through: null })
  })
})
