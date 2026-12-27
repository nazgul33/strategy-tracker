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
  test.each([
    ['the same day', '2026-12-10', '2026-12-10', 0],
    ['neighbours', '2026-12-10', '2026-12-11', 1],
    ['across a weekend', '2026-12-11', '2026-12-14', 1],
    ['three days across a weekend', '2026-12-10', '2026-12-15', 3],
    ['across Thanksgiving', '2026-11-25', '2026-11-27', 1],
    ['across 2027-01-01', '2026-12-31', '2027-01-04', 1],
    ['backwards over a weekend', '2026-12-14', '2026-12-11', -1],
    ['three days backwards', '2026-12-15', '2026-12-10', -3],
    // a day that is not a trading day counts from the next trading day on or after it
    ['two days of one weekend', '2026-12-12', '2026-12-13', 0],
    ['a Saturday to the Monday after it', '2026-12-12', '2026-12-14', 0],
    ['a Monday to the Saturday before it', '2026-12-14', '2026-12-12', 0],
    ['a Friday to the Saturday', '2026-12-11', '2026-12-12', 1],
    ['a Saturday to the Tuesday', '2026-12-12', '2026-12-15', 1],
  ])('%s: from %s to %s is %i', (_, from, to, days) => {
    expect(tradingDaysBetween(from, to)).toBe(days)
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
  test.each([
    ['2026-12-10', '2026-12-10', true], ['2026-12-10', '2026-12-15', true], ['2026-12-15', '2026-12-10', true],
    ['2026-12-10', '2026-12-16', false], ['2026-12-16', '2026-12-10', false],
    // years or more than 10 calendar days away
    ['2026-12-10', '2020-01-02', false], ['2026-12-10', '2026-12-21', false],
    // across a weekend: Thursday to Monday is 4 calendar days and 2 trading days, Wednesday to Monday 5 and 3
    ['2026-12-10', '2026-12-14', true], ['2026-12-09', '2026-12-14', true], ['2026-12-14', '2026-12-09', true],
  ])('%s and %s: within three trading days either way is %p', (a, b, expected) => {
    expect(near(a, b)).toBe(expected)
  })
})

describe('recordedBy and answeredBy', () => {
  test('recordedBy takes a provider row within three trading days, either way, and ignores an owner row, a row 4 days off and an old one', () => {
    const owner = split('2026-12-10', 'owner')
    const far = split('2026-12-16', 'provider')
    const old = split('2020-01-02', 'provider')
    const after = split('2026-12-15', 'provider')
    const before = split('2026-12-07', 'provider')
    expect(recordedBy(entry(), [old, owner, far])).toBeNull()
    expect(recordedBy(entry(), [old, owner, far, after])).toBe(after)
    expect(recordedBy(entry(), [before])).toBe(before)
    expect(recordedBy(entry(), [])).toBeNull()
  })

  test('answeredBy takes the owner\'s row as well, and skips an old one', () => {
    const owner = split('2026-12-10', 'owner')
    expect(answeredBy(entry(), [owner])).toBe(owner)
    expect(answeredBy(entry(), [split('2020-01-02', 'owner'), split('2026-12-16', 'owner')])).toBeNull()
    const provider = split('2026-12-11', 'provider')
    expect(answeredBy(entry(), [split('2020-01-02', 'owner'), provider])).toBe(provider)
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
