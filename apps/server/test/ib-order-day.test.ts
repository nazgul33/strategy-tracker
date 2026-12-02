import { describe, test, expect } from 'bun:test'
import { fillDay, nyNowOf, orderDay, pauseFrom } from '../src/domain/ib/order-day'

const at = (today: string, time: string) => ({ today, time })

describe('orderDay', () => {
  test('a trading day before the close shows today', () => {
    expect(orderDay(at('2026-12-08', '10:00'))).toBe('2026-12-08')
    expect(orderDay(at('2026-12-08', '03:00'))).toBe('2026-12-08')
    expect(orderDay(at('2026-12-08', '15:59'))).toBe('2026-12-08')
  })
  test('from 16:00 it is the next trading day', () => {
    expect(orderDay(at('2026-12-08', '16:00'))).toBe('2026-12-09')
    expect(orderDay(at('2026-12-11', '16:30'))).toBe('2026-12-14')
  })
  test('a weekend or a holiday shows the next trading day', () => {
    expect(orderDay(at('2026-12-05', '11:00'))).toBe('2026-12-07')
    expect(orderDay(at('2026-12-25', '10:00'))).toBe('2026-12-28')
  })
})

describe('fillDay', () => {
  test('a trading day before the close is the previous trading day', () => {
    expect(fillDay(at('2026-12-08', '03:00'))).toBe('2026-12-07')
    expect(fillDay(at('2026-12-08', '10:00'))).toBe('2026-12-07')
    expect(fillDay(at('2026-12-08', '15:59'))).toBe('2026-12-07')
  })
  test('from 16:00 it is today', () => {
    expect(fillDay(at('2026-12-08', '16:00'))).toBe('2026-12-08')
    expect(fillDay(at('2026-12-08', '23:30'))).toBe('2026-12-08')
  })
  test('a weekend or a holiday is the last trading day before it', () => {
    expect(fillDay(at('2026-12-05', '11:00'))).toBe('2026-12-04')
    expect(fillDay(at('2026-12-07', '09:00'))).toBe('2026-12-04')
    expect(fillDay(at('2026-12-25', '18:00'))).toBe('2026-12-24')
  })
})

describe('pauseFrom', () => {
  test('a trading day with no morning row starts today', () => {
    expect(pauseFrom(at('2026-12-08', '10:00'), false)).toBe('2026-12-08')
  })
  test('a trading day with a morning row starts on the next trading day', () => {
    expect(pauseFrom(at('2026-12-08', '10:00'), true)).toBe('2026-12-09')
  })
  test('a Saturday starts on Monday', () => {
    expect(pauseFrom(at('2026-12-05', '10:00'), false)).toBe('2026-12-07')
  })
})

describe('nyNowOf', () => {
  test('an injected clock is read once for the date and the time', () => {
    expect(nyNowOf({ today: () => '1999-01-01', now: () => new Date('2026-12-05T16:00:00Z') })).toEqual({ today: '2026-12-05', time: '11:00', at: Date.parse('2026-12-05T16:00:00Z') / 1000 })
    expect(nyNowOf({ today: () => '1999-01-01', now: () => new Date('2026-12-06T03:30:00Z') })).toEqual({ today: '2026-12-05', time: '22:30', at: Date.parse('2026-12-06T03:30:00Z') / 1000 })
  })
  test('without a clock the date comes from today()', () => {
    const n = nyNowOf({ today: () => '2026-12-08' })
    expect(n.today).toBe('2026-12-08')
    expect(n.time).toMatch(/^\d\d:\d\d$/)
  })
})
