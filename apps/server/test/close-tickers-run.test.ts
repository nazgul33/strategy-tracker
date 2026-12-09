import { describe, test, expect } from 'bun:test'
import { missingRun } from '../src/pipeline/close-tickers'

describe('missingRun', () => {
  test('0 when expected is stored; across a weekend; across Thanksgiving; six; capped at 7', () => {
    expect(missingRun('2026-11-23', null, '2026-11-23')).toBe(0)
    expect(missingRun('2026-11-24', null, '2026-11-23')).toBe(0)
    expect(missingRun('2026-11-20', null, '2026-11-23')).toBe(1)
    expect(missingRun('2026-11-25', null, '2026-11-30')).toBe(2)
    expect(missingRun('2027-05-04', null, '2027-05-12')).toBe(6)
    expect(missingRun('2026-01-05', null, '2026-11-23')).toBe(7)
  })

  test('with no stored close it counts from since; with neither it is 1', () => {
    expect(missingRun(null, '2026-11-14', '2026-11-23')).toBe(6)
    expect(missingRun(null, '2026-11-23', '2026-11-23')).toBe(1)
    expect(missingRun(null, '2026-11-24', '2026-11-23')).toBe(0)
    expect(missingRun(null, null, '2026-11-23')).toBe(1)
  })
})
