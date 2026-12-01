import { describe, expect, test } from 'bun:test'
import { addDays, isTradingDay, nextTradingDay, NYSE_YEARS, type ISODate } from '@st/calendar'
import { MAX_CALENDAR_GAP } from '../src/domain/split-calendar'
import { REACH_CALENDAR_DAYS } from '../src/domain/split-decisions'

// The two constants are shortcuts that assume the calendar: days further apart than they say are not walked. Pinned over the years
// the NYSE table covers, from every calendar day (the first step from a day that is not a trading day lands on the next trading day).
const years = Object.keys(NYSE_YEARS).map(Number).sort()
const first = `${years[0]}-01-01` as ISODate
const last = `${years.at(-1)}-12-01` as ISODate // five trading days after it are still inside the covered years

function widest(tradingDays: number): { gap: number; from: ISODate } {
  let worst = { gap: 0, from: first }
  for (let from = first; from <= last; from = addDays(from, 1)) {
    let to = from
    for (let i = 0; i < tradingDays; i++) to = nextTradingDay(to)
    const gap = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
    if (gap > worst.gap) worst = { gap, from }
  }
  return worst
}

describe('the calendar constants of the split calendar rules', () => {
  test('the table covers some years, so that the walk is not vacuous', () => {
    expect(years.length).toBeGreaterThanOrEqual(4)
    expect(isTradingDay('2026-12-10')).toBe(true)
  })

  test('three trading days never span more than MAX_CALENDAR_GAP calendar days', () => {
    const { gap, from } = widest(3)
    expect(gap, `widest from ${from}`).toBeLessThanOrEqual(MAX_CALENDAR_GAP)
  })

  test('five trading days never span more than the calendar days a hold\'s explanation allows', () => {
    const { gap, from } = widest(5)
    expect(gap, `widest from ${from}`).toBeLessThanOrEqual(REACH_CALENDAR_DAYS)
  })
})
