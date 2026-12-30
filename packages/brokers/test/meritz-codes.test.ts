import { expect, test } from 'bun:test'
import {
  compactOf, endOf, isoOf, orderKindOf, orderStatusOf, orderTypeOf, reservationKindOf, reservationTypeOf, sideOf, submitAtOf,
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

test('endOf reads the end texts, trimmed and in any letter case', () => {
  expect(endOf('Done for day')).toBe('expired')
  expect(endOf('Market is closed')).toBe('expired')
  expect(endOf(' market IS closed ')).toBe('expired')
  expect(endOf(' DONE FOR DAY ')).toBe('expired')
  expect(endOf('Client canceled the order')).toBe('cancelled')
  expect(endOf('client canceled the order')).toBe('cancelled')
  for (const other of ['', 'Not enough orderable amount', 'Done', 'Done for day.', 'Broker Rejected: The current time does not support this order type.']) expect(endOf(other)).toBeNull()
})

test('orderStatusOf: one case per rule, in order; a 0/0 row is open', () => {
  const cases: [stat: string, shares: number, filled: number, cancelled: number, reason: string, status: string][] = [
    ['1', 10, 0, 0, '', 'refused'], ['2', 10, 0, 0, '', 'refused'], ['4', 10, 0, 0, '', 'refused'], ['3', 10, 0, 0, '', 'cancelled'], ['3', 10, 4, 0, '', 'cancelled'],
    ['0', 10, 4, 6, '', 'cancelled'], ['0', 10, 10, 0, '', 'filled'], ['0', 10, 4, 0, '', 'partly'], ['0', 10, 0, 0, '', 'open'],
    ['0', 0, 0, 0, '', 'open'], ['1', 0, 0, 0, '', 'refused'], ['3', 0, 0, 0, '', 'cancelled'], ['0', 0, 0, 5, '', 'cancelled'],
    ['0', 10, 0, 0, 'Done for day', 'expired'], ['0', 10, 4, 0, 'Done for day', 'expired'], ['0', 10, 10, 0, 'Done for day', 'filled'],
    ['1', 10, 0, 0, 'Done for day', 'refused'], ['3', 10, 0, 0, 'Done for day', 'cancelled'], ['0', 10, 4, 6, 'Done for day', 'cancelled'],
    ['0', 10, 0, 0, 'Client canceled the order', 'open'], ['0', 10, 0, 0, 'Not enough orderable amount', 'open'],
    ['0', 10, 0, 0, 'Market is closed', 'expired'], ['0', 10, 10, 0, 'Market is closed', 'filled'],
    ['1', 10, 0, 0, 'Broker Rejected: The current time does not support this order type.', 'refused'],
  ]
  for (const [stat, shares, filled, cancelled, reason, status] of cases) {
    const row = { stat, shares, filled, cancelled, reason }
    expect([row, orderStatusOf(row)]).toEqual([row, status as never])
  }
})

test('isoOf and compactOf', () => {
  expect(isoOf('20261221')).toBe('2026-12-21')
  expect(compactOf('2026-12-21')).toBe('20261221')
  expect(thrown(() => isoOf('20260230'))).toMatchObject({ kind: 'parse', code: 'bad-date' })
  expect(thrown(() => isoOf(''))).toMatchObject({ kind: 'parse', code: 'bad-date' })
  expect(thrown(() => isoOf('2026-12-21'))).toMatchObject({ kind: 'parse', code: 'bad-date' })
})
