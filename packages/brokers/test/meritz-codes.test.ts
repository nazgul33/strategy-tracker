import { expect, test } from 'bun:test'
import {
  compactOf, isoOf, orderKindOf, orderStatusOf, orderTypeOf, reservationKindOf, reservationTypeOf, sideOf, submitAtOf,
} from '../src/meritz/codes'

function thrown(fn: () => unknown): unknown {
  try { fn() } catch (e) { return e }
  throw new Error('expected a throw')
}

test('orderTypeOf: 1 market, 2 limit, 4 loo, 5 loc, 6 moo, 7 moc, others other', () => {
  const table: [string, string][] = [['1', 'market'], ['2', 'limit'], ['4', 'loo'], ['5', 'loc'], ['6', 'moo'], ['7', 'moc'], ['8', 'other'], ['A', 'other']]
  for (const [code, want] of table) expect(orderTypeOf(code)).toBe(want as never)
})

test('reservationTypeOf: 1 limit, 2 market, 4 loo, 5 loc, 6 moo, 7 moc, others other', () => {
  const table: [string, string][] = [['1', 'limit'], ['2', 'market'], ['4', 'loo'], ['5', 'loc'], ['6', 'moo'], ['7', 'moc'], ['8', 'other']]
  for (const [code, want] of table) expect(reservationTypeOf(code)).toBe(want as never)
})

test('sideOf: 1 sell, 2 buy, anything else is a parse error bad-side', () => {
  expect(sideOf('1')).toBe('sell')
  expect(sideOf('2')).toBe('buy')
  expect(thrown(() => sideOf('8'))).toMatchObject({ kind: 'parse', code: 'bad-side' })
})

test('orderKindOf: 0 new, 1 modify, 2 cancel, anything else is a parse error', () => {
  expect(orderKindOf('0')).toBe('new')
  expect(orderKindOf('1')).toBe('modify')
  expect(orderKindOf('2')).toBe('cancel')
  expect(thrown(() => orderKindOf('8'))).toMatchObject({ kind: 'parse', code: 'bad-kind' })
})

test('reservationKindOf: 1 normal, 2 period-remaining, 3 period, 4 day, others other', () => {
  const table: [string, string][] = [['1', 'normal'], ['2', 'period-remaining'], ['3', 'period'], ['4', 'day'], ['8', 'other']]
  for (const [code, want] of table) expect(reservationKindOf(code)).toBe(want as never)
})

test('submitAtOf: 0 open, 1 close-10, 2 close-30, 3 open+30, others other', () => {
  const table: [string, string][] = [['0', 'open'], ['1', 'close-10'], ['2', 'close-30'], ['3', 'open+30'], ['8', 'other']]
  for (const [code, want] of table) expect(submitAtOf(code)).toBe(want as never)
})

test('orderStatusOf: one case per rule, in order', () => {
  const base = { stat: '0', shares: 10, filled: 0, cancelled: 0 }
  expect(orderStatusOf({ ...base, stat: '1' })).toBe('refused')
  expect(orderStatusOf({ ...base, stat: '2' })).toBe('refused')
  expect(orderStatusOf({ ...base, stat: '4' })).toBe('refused')
  expect(orderStatusOf({ ...base, stat: '3' })).toBe('cancelled')
  expect(orderStatusOf({ ...base, stat: '3', filled: 4 })).toBe('cancelled')
  expect(orderStatusOf({ ...base, cancelled: 6, filled: 4 })).toBe('cancelled')
  expect(orderStatusOf({ ...base, filled: 10 })).toBe('filled')
  expect(orderStatusOf({ ...base, filled: 4 })).toBe('partly')
  expect(orderStatusOf(base)).toBe('open')
})

test('orderStatusOf: a 0/0 row is open', () => {
  expect(orderStatusOf({ stat: '0', shares: 0, filled: 0, cancelled: 0 })).toBe('open')
  expect(orderStatusOf({ stat: '1', shares: 0, filled: 0, cancelled: 0 })).toBe('refused')
  expect(orderStatusOf({ stat: '3', shares: 0, filled: 0, cancelled: 0 })).toBe('cancelled')
  expect(orderStatusOf({ stat: '0', shares: 0, filled: 0, cancelled: 5 })).toBe('cancelled')
})

test('isoOf and compactOf', () => {
  expect(isoOf('20261221')).toBe('2026-12-21')
  expect(compactOf('2026-12-21')).toBe('20261221')
  expect(thrown(() => isoOf('20260230'))).toMatchObject({ kind: 'parse', code: 'bad-date' })
  expect(thrown(() => isoOf(''))).toMatchObject({ kind: 'parse', code: 'bad-date' })
  expect(thrown(() => isoOf('2026-12-21'))).toMatchObject({ kind: 'parse', code: 'bad-date' })
})
