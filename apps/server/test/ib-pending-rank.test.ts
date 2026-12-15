import { describe, expect, test } from 'bun:test'
import type { IbDayPlace } from '@st/strategies/infinite-buying'
import { rankOf } from '../src/domain/ib/confirm-checked-names'

type Row = { id: number; side: 'buy' | 'sell'; place: IbDayPlace }
const sorted = (rows: Row[]): number[] => [...rows].sort((a, b) => rankOf(a.side, a.place) - rankOf(b.side, b.place) || a.id - b.id).map((r) => r.id)

// No assumption gives a take-profit the place `after-close` yet, so the ordering "Confirm all" stores by is tested on the ranking itself.
describe('"Confirm all" ranks the rows of a day by the place their fills are stored with', () => {
  test('before the close first, then close buys, then close sells, then after the close', () => {
    expect(sorted([
      { id: 1, side: 'sell', place: 'after-close' }, { id: 2, side: 'sell', place: 'close' }, { id: 3, side: 'buy', place: 'close' },
      { id: 4, side: 'sell', place: 'before-close' },
    ])).toEqual([4, 3, 2, 1])
  })

  test('an after-close row is last whatever its side or id, and ties go by id', () => {
    expect(sorted([
      { id: 1, side: 'buy', place: 'after-close' }, { id: 2, side: 'sell', place: 'close' }, { id: 3, side: 'buy', place: 'close' },
      { id: 4, side: 'buy', place: 'close' }, { id: 5, side: 'sell', place: 'before-close' }, { id: 6, side: 'buy', place: 'before-close' },
    ])).toEqual([5, 6, 3, 4, 2, 1])
  })
})
