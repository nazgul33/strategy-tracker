import { describe, test, expect } from 'bun:test'
import { addTradingDays, answeredBy, isGone, isOpen, near, recordedBy, sameRatio, tradingDaysBetween } from '../src/domain/split-calendar'
import type { PriceSplitRow, SplitCalendarRow } from '../src/domain/repo-types'

const entry = (over: Partial<SplitCalendarRow> = {}): SplitCalendarRow => ({
  id: 1, ticker: 'AAA', effectiveOn: '2026-12-10', numerator: 2, denominator: 1, ratioText: '2 : 1', source: 'nasdaq',
  firstSeenAt: 1, lastSeenAt: 1, missed: 0, dismissedAt: null, askAfter: null, acknowledgedAt: null, announcedAt: null, goneToldAt: null, askedAt: null,
  ...over,
})
const split = (effectiveOn: string, source: 'provider' | 'owner'): PriceSplitRow => ({ ticker: 'AAA', effectiveOn, numerator: 2, denominator: 1, source, recordedAt: '2026-12-01 00:00:00' })

describe('gone and open', () => {
  test('gone from two missed reads on; open is neither gone nor dismissed', () => {
    expect(isGone({ missed: 1 })).toBe(false)
    expect(isGone({ missed: 2 })).toBe(true)
    expect(isOpen(entry())).toBe(true)
    expect(isOpen(entry({ missed: 1 }))).toBe(true)
    expect(isOpen(entry({ missed: 2 }))).toBe(false)
    expect(isOpen(entry({ dismissedAt: 5 }))).toBe(false)
    // a decision to watch or an acknowledgement does not close an entry
    expect(isOpen(entry({ askAfter: '2026-12-20', acknowledgedAt: 5 }))).toBe(true)
  })
})

describe('tradingDaysBetween and addTradingDays', () => {
  test('the same day is 0; neighbours are 1 apart', () => {
    expect(tradingDaysBetween('2026-12-10', '2026-12-10')).toBe(0)
    expect(tradingDaysBetween('2026-12-10', '2026-12-11')).toBe(1)
  })

  test('across a weekend (Friday 2026-12-11 to Monday 2026-12-14) it is 1', () => {
    expect(tradingDaysBetween('2026-12-11', '2026-12-14')).toBe(1)
    expect(tradingDaysBetween('2026-12-10', '2026-12-15')).toBe(3)
  })

  test('across a holiday (Thursday 2026-11-26 Thanksgiving, 2027-01-01) it is skipped', () => {
    expect(tradingDaysBetween('2026-11-25', '2026-11-27')).toBe(1)
    expect(tradingDaysBetween('2026-12-31', '2027-01-04')).toBe(1)
  })

  test('backwards it is negative', () => {
    expect(tradingDaysBetween('2026-12-14', '2026-12-11')).toBe(-1)
    expect(tradingDaysBetween('2026-12-15', '2026-12-10')).toBe(-3)
  })

  test('a day that is not a trading day counts from the next trading day on or after it', () => {
    // two days of one weekend are 0 apart; a Saturday is 0 from the Monday after it
    expect(tradingDaysBetween('2026-12-12', '2026-12-13')).toBe(0)
    expect(tradingDaysBetween('2026-12-12', '2026-12-14')).toBe(0)
    expect(tradingDaysBetween('2026-12-14', '2026-12-12')).toBe(0)
    expect(tradingDaysBetween('2026-12-11', '2026-12-12')).toBe(1)
    expect(tradingDaysBetween('2026-12-12', '2026-12-15')).toBe(1)
  })

  test('addTradingDays steps over weekends and holidays, both ways; 0 stays', () => {
    expect(addTradingDays('2026-12-10', 0)).toBe('2026-12-10')
    expect(addTradingDays('2026-12-11', 1)).toBe('2026-12-14')
    expect(addTradingDays('2026-12-14', -1)).toBe('2026-12-11')
    expect(addTradingDays('2026-11-25', 2)).toBe('2026-11-30')
    expect(addTradingDays('2026-12-31', 1)).toBe('2027-01-04')
    expect(addTradingDays('2027-01-04', -3)).toBe('2026-12-29')
  })
})

describe('near', () => {
  test('3 trading days either way is near, 4 is not', () => {
    expect(near('2026-12-10', '2026-12-10')).toBe(true)
    expect(near('2026-12-10', '2026-12-15')).toBe(true)
    expect(near('2026-12-15', '2026-12-10')).toBe(true)
    expect(near('2026-12-10', '2026-12-16')).toBe(false)
    expect(near('2026-12-16', '2026-12-10')).toBe(false)
  })
})

describe('rows far away', () => {
  test('a row years or more than 10 calendar days away is not near; one 4 or 5 calendar days away across a weekend still is', () => {
    expect(near('2026-12-10', '2020-01-02')).toBe(false)
    expect(near('2026-12-10', '2026-12-21')).toBe(false)
    // Thursday to Monday: 4 calendar days, 2 trading days; Wednesday to Monday: 5 and 3
    expect(near('2026-12-10', '2026-12-14')).toBe(true)
    expect(near('2026-12-09', '2026-12-14')).toBe(true)
    expect(near('2026-12-14', '2026-12-09')).toBe(true)
  })

  test('recordedBy and answeredBy skip an old row and still find the near one', () => {
    const old = split('2020-01-02', 'provider')
    const oldOwner = split('2020-01-02', 'owner')
    const monday = split('2026-12-14', 'provider')
    expect(recordedBy(entry(), [old, oldOwner])).toBeNull()
    expect(answeredBy(entry(), [old, oldOwner])).toBeNull()
    expect(recordedBy(entry(), [old, monday])).toBe(monday)
    expect(answeredBy(entry(), [oldOwner, monday])).toBe(monday)
  })
})

describe('recordedBy and answeredBy', () => {
  test('recordedBy takes a provider row within three trading days, either way, and ignores an owner row and a row 4 days off', () => {
    const owner = split('2026-12-10', 'owner')
    const far = split('2026-12-16', 'provider')
    const after = split('2026-12-15', 'provider')
    const before = split('2026-12-07', 'provider')
    expect(recordedBy(entry(), [owner, far])).toBeNull()
    expect(recordedBy(entry(), [owner, far, after])).toBe(after)
    expect(recordedBy(entry(), [before])).toBe(before)
    expect(recordedBy(entry(), [])).toBeNull()
  })

  test('answeredBy takes the owner\'s row as well', () => {
    const owner = split('2026-12-10', 'owner')
    expect(answeredBy(entry(), [owner])).toBe(owner)
    expect(answeredBy(entry(), [split('2026-12-16', 'owner')])).toBeNull()
    const provider = split('2026-12-11', 'provider')
    expect(answeredBy(entry(), [provider])).toBe(provider)
  })
})

describe('sameRatio', () => {
  test('100/799 and 1/8 are within 20000 ppm; 1/4 and 1/5 are not', () => {
    expect(sameRatio({ numerator: 100, denominator: 799 }, { numerator: 1, denominator: 8 }, 20_000)).toBe(true)
    expect(sameRatio({ numerator: 1, denominator: 4 }, { numerator: 1, denominator: 5 }, 20_000)).toBe(false)
  })

  test('exactly at the limit counts; one part beyond does not; it is symmetric', () => {
    // 102 against 100 differ by 2 of the larger, 102: 19607.84 ppm
    expect(sameRatio({ numerator: 102, denominator: 1 }, { numerator: 100, denominator: 1 }, 19_607)).toBe(false)
    expect(sameRatio({ numerator: 102, denominator: 1 }, { numerator: 100, denominator: 1 }, 19_608)).toBe(true)
    expect(sameRatio({ numerator: 100, denominator: 1 }, { numerator: 102, denominator: 1 }, 19_608)).toBe(true)
    // exactly 20000 ppm: 98 against 100
    expect(sameRatio({ numerator: 98, denominator: 1 }, { numerator: 100, denominator: 1 }, 20_000)).toBe(true)
    expect(sameRatio({ numerator: 98, denominator: 1 }, { numerator: 100, denominator: 1 }, 19_999)).toBe(false)
    expect(sameRatio({ numerator: 3, denominator: 2 }, { numerator: 3, denominator: 2 }, 0)).toBe(true)
  })

  test('the largest parts do not overflow', () => {
    const big = { numerator: 1_000_000, denominator: 1 }
    expect(sameRatio(big, { numerator: 999_999, denominator: 1 }, 1)).toBe(true)
    expect(sameRatio(big, { numerator: 999_990, denominator: 1 }, 1)).toBe(false)
    expect(sameRatio({ numerator: 1, denominator: 1_000_000 }, { numerator: 1_000_000, denominator: 1 }, 20_000)).toBe(false)
  })
})
