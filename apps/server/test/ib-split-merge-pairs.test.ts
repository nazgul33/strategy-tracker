import { describe, expect, test } from 'bun:test'
import { pairsOf, touchedBy } from '../src/domain/ib/split-merge'
import type { PriceSplitRow } from '../src/domain/repo-types'

const row = (effectiveOn: string, numerator: number, denominator: number, source: 'provider' | 'owner', keptApart?: boolean): PriceSplitRow =>
  ({ ticker: 'TQQQ', effectiveOn, numerator, denominator, source, recordedAt: 'x', ...(keptApart === undefined ? {} : { keptApart }) })

describe('pairsOf', () => {
  test('an owner row and a provider row of 2-for-1 one trading day apart are a pair; 4-for-2 against 2-for-1 too', () => {
    expect(pairsOf([row('2026-12-08', 2, 1, 'owner'), row('2026-12-09', 2, 1, 'provider')])).toEqual([{ ownerOn: '2026-12-08', providerOn: '2026-12-09', ratioNum: 2, ratioDen: 1 }])
    expect(pairsOf([row('2026-12-09', 2, 1, 'provider'), row('2026-12-08', 4, 2, 'owner')])).toEqual([{ ownerOn: '2026-12-08', providerOn: '2026-12-09', ratioNum: 2, ratioDen: 1 }])
    // the provider's day may be the earlier one, and three trading days apart is still near
    expect(pairsOf([row('2026-12-07', 3, 2, 'provider'), row('2026-12-10', 3, 2, 'owner')])).toEqual([{ ownerOn: '2026-12-10', providerOn: '2026-12-07', ratioNum: 3, ratioDen: 2 }])
  })

  test('no pair: the same day, another ratio, four trading days apart, an owner row kept apart, two provider rows', () => {
    expect(pairsOf([row('2026-12-08', 2, 1, 'owner'), row('2026-12-08', 2, 1, 'provider')])).toEqual([])
    expect(pairsOf([row('2026-12-08', 2, 1, 'owner'), row('2026-12-09', 3, 1, 'provider')])).toEqual([])
    expect(pairsOf([row('2026-12-08', 2, 1, 'owner'), row('2026-12-14', 2, 1, 'provider')])).toEqual([])
    expect(pairsOf([row('2026-12-08', 2, 1, 'owner', true), row('2026-12-09', 2, 1, 'provider')])).toEqual([])
    expect(pairsOf([row('2026-12-08', 2, 1, 'provider'), row('2026-12-09', 2, 1, 'provider')])).toEqual([])
    expect(pairsOf([row('2026-12-08', 2, 1, 'owner'), row('2026-12-09', 2, 1, 'owner')])).toEqual([])
  })

  test('the pairs come ascending by the owner day; a provider row pairs with one owner row only', () => {
    const rows = [
      row('2026-12-15', 3, 2, 'owner'), row('2026-12-16', 3, 2, 'provider'), row('2026-12-09', 2, 1, 'owner'), row('2026-12-08', 2, 1, 'owner'), row('2026-12-10', 2, 1, 'provider'),
    ]
    expect(pairsOf(rows)).toEqual([
      { ownerOn: '2026-12-08', providerOn: '2026-12-10', ratioNum: 2, ratioDen: 1 },
      { ownerOn: '2026-12-15', providerOn: '2026-12-16', ratioNum: 3, ratioDen: 2 },
    ])
  })
})

describe('touchedBy', () => {
  const pair = { ownerOn: '2026-12-08', providerOn: '2026-12-09', ratioNum: 2, ratioDen: 1 }
  const cycles = (startDate: string) => ({ cycles: [{ startDate }] as never })

  test('a latest cycle that starts after the later day is not touched', () => {
    expect(touchedBy(cycles('2026-12-10'), pair)).toBe(false)
    expect(touchedBy(cycles('2026-12-09'), pair)).toBe(true)
    expect(touchedBy(cycles('2026-12-01'), pair)).toBe(true)
    expect(touchedBy({ cycles: [] }, pair)).toBe(false)
  })

  test('the later of the two days counts, whichever is the owner\'s', () => {
    expect(touchedBy(cycles('2026-12-09'), { ...pair, ownerOn: '2026-12-09', providerOn: '2026-12-08' })).toBe(true)
  })
})
