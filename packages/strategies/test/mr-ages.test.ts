import { describe, test, expect } from 'bun:test'
import { advanceDay, applyBuyFill, emptyState, type ISODate, type RunState } from '@st/core'
import { isTradingDay, nextTradingDay } from '@st/calendar'
import { ageBuckets, ageState } from '@st/strategies'

// The happy path: a run planned every trading morning, no pause, no failure. The old rule steps the
// stored age with `advanceDay` once per morning; the one rule derives the age from the buy date and the day.
const tradingDaysAfter = (from: ISODate, count: number): ISODate[] => {
  const days: ISODate[] = []
  let cur = from
  while (days.length < count) {
    cur = nextTradingDay(cur)
    days.push(cur)
  }
  return days
}

const held = (filledOn: ISODate): RunState => {
  const s = emptyState(10)
  s.cashCents = 1_000_000
  return applyBuyFill(s, 3, 10, 1_000_000n, 0, filledOn)
}

// Buy dates on a Monday, the day before Thanksgiving and the Wednesday before Christmas (a closed Friday, a closed Thursday).
const BUY_DATES: ISODate[] = ['2026-11-02', '2026-11-25', '2026-12-23']

describe('the morning age of a bucket on the happy path', () => {
  for (const buyDate of BUY_DATES) {
    test(`bought ${buyDate}: the age and the turn to force_sell match the advanceDay sequence over 30 trading days`, () => {
      let old = held(buyDate)
      const bought = held(buyDate)
      for (const [i, day] of tradingDaysAfter(buyDate, 30).entries()) {
        old = advanceDay(old, 20)
        const derived = ageBuckets({}, day, { 3: buyDate })[3]!
        expect(derived).toBe(i + 1)
        expect(old.ages[3]).toBe(derived)
        expect(old.buckets[3]!.state).toBe(derived > 20 ? 'force_sell' : 'held')
        // the derived state needs no history: it is the same from the bought state on any day, and from the stepped state
        expect(ageState(bought, day, 20)).toEqual(old)
        expect(ageState(old, day, 20)).toEqual(old)
      }
    })
  }

  test('a run left unplanned for days (a pause, a failed morning) reads the trading-day age on the next morning', () => {
    const buyDate: ISODate = '2026-11-02'
    const days = tradingDaysAfter(buyDate, 30)
    expect(ageState(held(buyDate), days[4]!, 20).ages[3]).toBe(5)
    expect(ageState(held(buyDate), days[19]!, 20).buckets[3]!.state).toBe('held')
    expect(ageState(held(buyDate), days[20]!, 20).buckets[3]!.state).toBe('force_sell')
    expect(ageState(held(buyDate), days[29]!, 20).ages[3]).toBe(30)
  })

  test('a booking before 07:30 on a trading day does not age the bucket one day early', () => {
    const buyDate: ISODate = '2026-11-02'
    const day = tradingDaysAfter(buyDate, 1)[0]!
    // booked on `day` before the plan: the bucket is one day old; the 07:30 plan keeps it at one
    const booked = held(buyDate)
    booked.ages[3] = ageBuckets(booked.ages, day, { 3: buyDate })[3]!
    expect(booked.ages[3]).toBe(1)
    expect(ageState(booked, day, 20).ages[3]).toBe(1)
  })

  test('a bucket with no buy date keeps its stored age', () => {
    const s = held('')
    s.ages[3] = 7
    expect(ageState(s, '2026-11-09', 20).ages[3]).toBe(7)
  })

  test('the 21st trading day after the buy is the first force_sell morning', () => {
    const days = tradingDaysAfter('2026-11-02', 21)
    expect(isTradingDay(days[20]!)).toBe(true)
    expect(ageBuckets({}, days[19]!, { 3: '2026-11-02' })[3]).toBe(20)
    expect(ageBuckets({}, days[20]!, { 3: '2026-11-02' })[3]).toBe(21)
  })
})
