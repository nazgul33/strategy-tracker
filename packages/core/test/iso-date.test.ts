import { describe, expect, test } from 'bun:test'
import { isIsoDate } from '../src/iso-date'

describe('isIsoDate', () => {
  test('accepts a real calendar date, including a leap day', () => {
    expect(isIsoDate('2026-11-10')).toBe(true)
    expect(isIsoDate('2028-02-29')).toBe(true)
  })

  test('refuses a day the calendar rolls over', () => {
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2027-02-29')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('2026-00-10')).toBe(false)
  })

  test('refuses a wrong shape', () => {
    for (const v of [' 2026-11-10', '2026-11-10 ', '2026-1-10', '20261110', '2026-11-10T00:00:00Z', '', 'today']) expect(isIsoDate(v)).toBe(false)
  })

  test('refuses a value that is not a string', () => {
    for (const v of [undefined, null, 20261110, {}, ['2026-11-10']]) expect(isIsoDate(v)).toBe(false)
  })
})
