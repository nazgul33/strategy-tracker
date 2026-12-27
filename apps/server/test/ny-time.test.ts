import { describe, expect, test } from 'bun:test'
import { etClock, etTime, todayEt } from '../src/domain/ny-time'

describe('New York time helpers', () => {
  test('etTime and todayEt are New York time in winter and summer', () => {
    expect(etTime(new Date('2027-01-15T09:30:00Z'))).toBe('04:30')
    expect(etTime(new Date('2027-07-15T08:30:00Z'))).toBe('04:30')
    expect(etTime(new Date('2026-11-25T05:00:00Z'))).toBe('00:00')
    expect(todayEt(new Date('2027-01-16T04:59:00Z'))).toBe('2027-01-15')
    expect(todayEt(new Date('2027-01-16T05:00:00Z'))).toBe('2027-01-16')
  })

  test('etClock is New York HH:MM:SS', () => {
    expect(etClock(new Date('2026-12-18T14:40:05Z'))).toBe('09:40:05')
    expect(etClock(new Date('2026-07-01T13:30:00Z'))).toBe('09:30:00')
    expect(etClock(new Date('2026-12-19T05:00:00Z'))).toBe('00:00:00')
  })
})
