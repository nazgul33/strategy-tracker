import { expect, test } from 'bun:test'
import { foldAmendments } from '../src/meritz/amend'
import type { OrderState } from '../src/types'

const order = (orderNo: string, over: Partial<OrderState> = {}): OrderState => ({
  ref: { orderNo, orderDate: '2026-12-21' }, originalOrderNo: null, ticker: 'AAPL', orderExchange: '0537', side: 'buy',
  type: 'limit', kind: 'new', shares: 10, filledShares: 0, cancelledShares: 0, price: 1_000_000n, avgFillPrice: null,
  filledAmount: 0n, fee: null, feeParts: null, status: 'open', refusal: null, placedAt: '2026-12-21 09:30:00',
  placedAtMs: Date.parse('2026-12-21T00:30:00Z'), fraction: false, ...over,
})

test('a confirmed cancel row cancels its order and keeps its filled shares', () => {
  const a = order('1', { filledShares: 4, status: 'partly' })
  const cancel = order('2', { kind: 'cancel', originalOrderNo: '1', cancelledShares: 6, status: 'cancelled' })
  const out = foldAmendments([a, cancel], 'today')
  expect(out).toHaveLength(1)
  expect(out[0]).toMatchObject({ ref: { orderNo: '1' }, status: 'cancelled', filledShares: 4, cancelledShares: 6 })
})

test('a cancel of a modified order reaches the first order through the modify chain', () => {
  const a = order('1')
  const b = order('2', { kind: 'modify', originalOrderNo: '1' })
  const c = order('3', { kind: 'cancel', originalOrderNo: '2', cancelledShares: 10, status: 'cancelled' })
  const out = foldAmendments([a, b, c], 'today')
  expect(out.map((o) => [o.ref.orderNo, o.status])).toEqual([['1', 'cancelled'], ['2', 'cancelled']])
})

test('a confirmed modify row is its own order and ends its target', () => {
  const a = order('1')
  const b = order('2', { kind: 'modify', originalOrderNo: '1', price: 1_010_000n })
  const out = foldAmendments([a, b], 'today')
  expect(out).toHaveLength(2)
  expect(out[0]).toMatchObject({ ref: { orderNo: '1' }, status: 'cancelled' })
  expect(out[1]).toMatchObject({ ref: { orderNo: '2' }, kind: 'modify', originalOrderNo: '1', status: 'open' })
})

test('in the history a cancel row in state 0 cancels the rest of its target', () => {
  const a = order('1', { filledShares: 4, status: 'partly' })
  const cancel = order('2', { kind: 'cancel', originalOrderNo: '1', shares: 10, status: 'open' })
  const out = foldAmendments([a, cancel], 'history')
  expect(out).toHaveLength(1)
  expect(out[0]).toMatchObject({ status: 'cancelled', filledShares: 4, cancelledShares: 6 })
})

test('an unconfirmed or refused cancel or modify changes nothing', () => {
  const amend = (over: Partial<OrderState>) => order('2', { originalOrderNo: '1', ...over })
  const cases: [Parameters<typeof foldAmendments>[1], OrderState][] = [
    ['today', amend({ kind: 'cancel', cancelledShares: 0 })],
    ['today', amend({ kind: 'modify', status: 'refused' })],
    ['history', amend({ kind: 'cancel', status: 'refused' })],
    // today a cancel row of state 0 is not enough
    ['today', amend({ kind: 'cancel', status: 'open' })],
  ]
  for (const [source, row] of cases) expect(foldAmendments([order('1'), row], source)).toEqual([order('1'), row])
})

test('a cancel row with no target in the rows is dropped, and the rows do not mutate', () => {
  const a = order('1')
  const stray = order('9', { kind: 'cancel', originalOrderNo: '8', cancelledShares: 3, status: 'cancelled' })
  const before = JSON.stringify([a, stray], (_k, v) => (typeof v === 'bigint' ? String(v) : v))
  expect(foldAmendments([a, stray], 'today')).toEqual([a])
  expect(JSON.stringify([a, stray], (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(before)
})

test('a cancel dated the day after its target still finds it, and the nearest earlier date wins', () => {
  const dated = (date: string, no: string, over: Partial<OrderState> = {}) => order(no, { ref: { orderNo: no, orderDate: date as never }, ...over })
  const d19 = dated('2026-12-19', '1')
  const d21 = dated('2026-12-21', '1', { filledShares: 4, status: 'partly' })
  const cancel = (date: string) => dated(date, '2', { kind: 'cancel', originalOrderNo: '1', cancelledShares: 6, status: 'cancelled' })
  const next = foldAmendments([d19, d21, cancel('2026-12-22')], 'today')
  expect(next.map((o) => [o.ref.orderDate, o.status])).toEqual([['2026-12-19', 'open'], ['2026-12-21', 'cancelled']])
  expect(next[1]).toMatchObject({ filledShares: 4, cancelledShares: 6 })
  const between = foldAmendments([d19, d21, cancel('2026-12-20')], 'today')
  expect(between.map((o) => [o.ref.orderDate, o.status])).toEqual([['2026-12-19', 'cancelled'], ['2026-12-21', 'partly']])
})

test('a modify dated the day after its target ends it and stays as its own order', () => {
  const a = order('1')
  const b = order('2', { ref: { orderNo: '2', orderDate: '2026-12-22' }, kind: 'modify', originalOrderNo: '1' })
  const out = foldAmendments([a, b], 'history')
  expect(out.map((o) => [o.ref.orderNo, o.status])).toEqual([['1', 'cancelled'], ['2', 'open']])
})

test('a cancel finds nothing on a later date than its own', () => {
  const a = order('1', { ref: { orderNo: '1', orderDate: '2026-12-22' } })
  const cancel = order('2', { kind: 'cancel', originalOrderNo: '1', cancelledShares: 10, status: 'cancelled' })
  expect(foldAmendments([a, cancel], 'today').map((o) => o.status)).toEqual(['open'])
})

test('an expired order is not open: a later cancel row leaves it expired and is still dropped', () => {
  const rows = [order('1', { status: 'expired', shares: 10, filledShares: 4 }), order('2', { kind: 'cancel', originalOrderNo: '1', shares: 10 })]
  const out = foldAmendments(rows, 'history')
  expect(out).toHaveLength(1)
  expect(out[0]).toMatchObject({ status: 'expired', filledShares: 4, cancelledShares: 0 })
})

test('an expired order is not ended by a later modify row, and an expired modify row still ends its target', () => {
  const kept = foldAmendments([order('1', { status: 'expired' }), order('2', { kind: 'modify', originalOrderNo: '1' })], 'today')
  expect(kept.map((o) => o.status)).toEqual(['expired', 'open'])
  const ended = foldAmendments([order('1'), order('2', { kind: 'modify', originalOrderNo: '1', status: 'expired' })], 'today')
  expect(ended.map((o) => o.status)).toEqual(['cancelled', 'expired'])
})
