import { describe, expect, test } from 'bun:test'
import { addDays, type ISODate } from '@st/calendar'
import { adjustedHoldSplit } from '../src/domain/hold-adjusted'
import { inReach, REACH_CALENDAR_DAYS, REACH_TRADING_DAYS } from '../src/domain/split-decisions'
import { tradingDaysBetween } from '../src/domain/split-calendar'
import type { PriceSplitRow } from '../src/domain/repo-types'

// The reach `hold-adjusted.ts` walked before it called `inReach`, kept here to pin that both agree on every day.
function legacyReach(through: ISODate, day: ISODate): boolean {
  if (day <= through || day > addDays(through, REACH_CALENDAR_DAYS)) return false
  const reach = tradingDaysBetween(through, day)
  return reach >= 1 && reach <= REACH_TRADING_DAYS
}

// A Thursday, a Saturday, and the Thursday before Good Friday (2026-04-03).
const KEPT: ISODate[] = ['2026-03-12', '2026-03-14', '2026-04-02']

describe('the reach of a hold', () => {
  test('the day before, the first, the last and the day after', () => {
    expect(inReach('2026-03-12', '2026-03-11')).toBe(false)
    expect(inReach('2026-03-12', '2026-03-12')).toBe(false)
    expect(inReach('2026-03-12', '2026-03-13')).toBe(true)
    expect(inReach('2026-03-12', '2026-03-19')).toBe(true)
    expect(inReach('2026-03-12', '2026-03-20')).toBe(false)
    expect(inReach('2026-03-14', '2026-03-16')).toBe(false)
    expect(inReach('2026-03-14', '2026-03-17')).toBe(true)
    expect(inReach('2026-03-14', '2026-03-23')).toBe(true)
    expect(inReach('2026-03-14', '2026-03-24')).toBe(false)
    expect(inReach('2026-04-02', '2026-04-03')).toBe(true) // a closed day counts as the next trading day
    expect(inReach('2026-04-02', '2026-04-06')).toBe(true)
    expect(inReach('2026-04-02', '2026-04-10')).toBe(true)
    expect(inReach('2026-04-02', '2026-04-13')).toBe(false)
    expect(inReach('2026-04-02', '2026-04-02')).toBe(false)
  })

  test('agrees with the walk hold-adjusted.ts made, on every day 20 before to 20 after', () => {
    for (const kept of KEPT) {
      for (let d = -20; d <= 20; d++) {
        const day = addDays(kept, d)
        expect({ kept, day, reach: inReach(kept, day) }).toEqual({ kept, day, reach: legacyReach(kept, day) })
      }
    }
  })

  test('adjustedHoldSplit takes a provider split only inside the reach', () => {
    const split = (effectiveOn: ISODate): PriceSplitRow =>
      ({ ticker: 'X', effectiveOn, numerator: 2, denominator: 1, source: 'provider', recordedAt: '', recordedAtMs: 2000 })
    const hold = { at: 1000, factorPpm: 500_000, through: '2026-03-12' as ISODate }
    const hit = (day: ISODate): boolean => adjustedHoldSplit(hold, null, [split(day)]) !== null
    expect([hit('2026-03-11'), hit('2026-03-12'), hit('2026-03-13'), hit('2026-03-19'), hit('2026-03-20')]).toEqual([false, false, true, true, false])
  })
})
