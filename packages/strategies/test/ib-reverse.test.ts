import { describe, test, expect } from 'bun:test'
import { cmpTenths, reverseAboveOn, reverseFits, scheduleFixedOn, tenthsText } from '@st/strategies/infinite-buying'

describe('ib reverse threshold', () => {
  test('reverseAboveOn: no schedule -> (N − 1) × 10; openTenths before the first change; the last change on or before the morning; null -> N − 1', () => {
    expect(reverseAboveOn({ splits: 20 }, '2026-12-08')).toBe(190)
    expect(reverseAboveOn({ splits: 40 }, '2026-12-08')).toBe(390)
    const reverse = { openTenths: 170, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: null, onPrice: false }] }
    expect(reverseAboveOn({ splits: 20, reverse }, '2026-12-08')).toBe(170)
    expect(reverseAboveOn({ splits: 20, reverse }, '2026-12-09')).toBe(190)
    expect(reverseAboveOn({ splits: 20, reverse }, '2026-12-10')).toBe(190)
    const two = { openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: 150, onPrice: false }, { from: '2026-12-11', tenths: 180, onPrice: false }] }
    expect(reverseAboveOn({ splits: 20, reverse: two }, '2026-12-08')).toBe(190)
    expect(reverseAboveOn({ splits: 20, reverse: two }, '2026-12-10')).toBe(150)
    expect(reverseAboveOn({ splits: 20, reverse: two }, '2026-12-11')).toBe(180)
  })
  test('reverseFits: 20 splits takes 100..199, not 99, 200 or 17.5', () => {
    expect(reverseFits(100, 20)).toBe(true)
    expect(reverseFits(199, 20)).toBe(true)
    expect(reverseFits(99, 20)).toBe(false)
    expect(reverseFits(200, 20)).toBe(false)
    expect(reverseFits(17.5, 20)).toBe(false)
    expect(reverseFits(200, 40)).toBe(true)
    expect(reverseFits(399, 40)).toBe(true)
  })
  test('tenthsText', () => {
    expect(tenthsText(175)).toBe('17.5')
    expect(tenthsText(190)).toBe('19.0')
    expect(tenthsText(100)).toBe('10.0')
  })
  test('cmpTenths is exact', () => {
    expect(cmpTenths({ num: 35n, den: 2n }, 175)).toBe(0)
    expect(cmpTenths({ num: 35001n, den: 2000n }, 175)).toBe(1)
    expect(cmpTenths({ num: 1749n, den: 100n }, 175)).toBe(-1)
  })
  test('scheduleFixedOn keeps earlier changes and replaces the morning and later ones', () => {
    const s = {
      openTenths: 170, openOnPrice: false,
      changes: [{ from: '2026-12-08', tenths: 160, onPrice: false }, { from: '2026-12-10', tenths: 180, onPrice: false }, { from: '2026-12-11', tenths: null, onPrice: false }],
    }
    expect(scheduleFixedOn(s, '2026-12-10', 150, false)).toEqual({
      openTenths: 170, openOnPrice: false, changes: [{ from: '2026-12-08', tenths: 160, onPrice: false }, { from: '2026-12-10', tenths: 150, onPrice: false }],
    })
    expect(scheduleFixedOn(undefined, '2026-12-09', 175, false)).toEqual({ openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: 175, onPrice: false }] })
    expect(scheduleFixedOn(s, '2026-12-07', 155, false)).toEqual({ openTenths: 170, openOnPrice: false, changes: [{ from: '2026-12-07', tenths: 155, onPrice: false }] })
  })
})
