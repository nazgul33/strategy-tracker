import { describe, expect, it } from 'bun:test'
import { ibAssumeDay } from '@st/strategies/infinite-buying'
import { labelRows, type IbDayExpected } from '../src/domain/ib/pending-labels'
import { A_DAY, DAY_ORDERS, order } from './ib-assumed-fixture'

const CLOSE = 310_200n
const HIGH = 318_000n

// Main buy LOC 12 @ 31.40 filled at the close, average buy LOC 12 @ 30.55 and quarter sell LOC 25 @ 33.10 not filled, take-profit limit sell
// 75 @ 36.20 uncertain (the high 31.80 stayed below it).
const checkedDay = (orders = DAY_ORDERS): IbDayExpected => ({ date: A_DAY, rows: ibAssumeDay(orders, CLOSE, HIGH), checked: true, close: CLOSE, high: HIGH })
const DAYS = new Map([[A_DAY, checkedDay()]])

type Row = Parameters<typeof labelRows>[0][number]
const row = (id: number, side: 'buy' | 'sell', shares: number, orderPrice: bigint | null, filledOn = A_DAY): Row => ({ id, side, shares, orderPrice, filledOn })
const one = (r: Row, days = DAYS) => labelRows([r], days, []).get(r.id)!

describe('labels of waiting IB rows', () => {
  it('as expected: the order price, the side and the shares of an order assumed filled', () => {
    expect(one(row(1, 'buy', 12, 314_000n))).toMatchObject({ label: 'as-expected', row: { outcome: 'filled', fillPrice: CLOSE } })
  })

  it('differs: the order matches but its shares differ', () => {
    expect(one(row(1, 'buy', 10, 314_000n))).toMatchObject({ label: 'differs', row: { outcome: 'filled' } })
  })

  it('differs: the order matches but it was assumed not filled', () => {
    expect(one(row(1, 'buy', 12, 305_500n))).toMatchObject({ label: 'differs', row: { outcome: 'not-filled' } })
  })

  it('differs: the order matches but it is uncertain', () => {
    expect(one(row(1, 'sell', 75, 362_000n))).toMatchObject({ label: 'differs', row: { outcome: 'uncertain' } })
  })

  it('differs: among orders with the row\'s side and order price, the one with the row\'s shares is taken, not the first', () => {
    // A quarter sell of 25 (not filled) is sent before a take-profit of 75 (uncertain), both at one price.
    const days = new Map([[A_DAY, checkedDay([order('sell', 'loc', 'quarter', 362_000n, 25), order('sell', 'limit', 'take-profit', 362_000n, 75)])]])
    expect(one(row(1, 'sell', 75, 362_000n), days)).toMatchObject({ label: 'differs', row: { order: { kind: 'take-profit', shares: 75 }, outcome: 'uncertain' } })
    expect(one(row(2, 'sell', 25, 362_000n), days)).toMatchObject({ label: 'differs', row: { order: { kind: 'quarter', shares: 25 } } })
    // With no order of the row's shares, the first of them is taken.
    expect(one(row(3, 'sell', 40, 362_000n), days)).toMatchObject({ label: 'differs', row: { order: { kind: 'quarter' } } })
  })

  it('not expected: no order has that side and order price', () => {
    expect(one(row(1, 'buy', 5, 308_000n))).toEqual({ label: 'not-expected', row: null })
    // The price is the quarter sell's, but the side is not.
    expect(one(row(2, 'buy', 25, 331_000n))).toEqual({ label: 'not-expected', row: null })
  })

  it('no order price on the row: the side and shares of one order assumed filled', () => {
    expect(one(row(1, 'buy', 12, null))).toMatchObject({ label: 'as-expected', row: { order: { kind: 'main' } } })
    expect(one(row(2, 'buy', 5, null))).toEqual({ label: 'not-expected', row: null })
    expect(one(row(3, 'sell', 25, null))).toMatchObject({ label: 'differs', row: { order: { kind: 'quarter' }, outcome: 'not-filled' } })
  })

  it('a row with no order price takes a free order of its shares whatever its outcome, before it reads already booked', () => {
    // The quarter sell of 25 was not filled; the take-profit of 75 is uncertain.
    expect(one(row(1, 'sell', 25, null))).toMatchObject({ label: 'differs', row: { order: { kind: 'quarter', shares: 25 }, outcome: 'not-filled' } })
    // Main is filled (as expected); the second bare 12-share buy takes the average order, not filled.
    const both = labelRows([row(2, 'buy', 12, null), row(3, 'buy', 12, null)], DAYS, [])
    expect(both.get(2)?.label).toBe('as-expected')
    expect(both.get(3)).toMatchObject({ label: 'differs', row: { order: { kind: 'average' }, outcome: 'not-filled' } })
    // The take-profit pass comes first: a bare 75-share sell takes the take-profit.
    expect(one(row(4, 'sell', 75, null))).toMatchObject({ label: 'differs', row: { order: { kind: 'take-profit' } } })
  })

  it('a market-on-close order (no price) is matched by a row with no order price', () => {
    const days = new Map([[A_DAY, checkedDay([order('sell', 'moc', 'reverse-sell', null, 8)])]])
    expect(one(row(1, 'sell', 8, null), days)).toMatchObject({ label: 'as-expected', row: { order: { type: 'moc', price: null } } })
    expect(one(row(2, 'sell', 8, 314_000n), days)).toEqual({ label: 'not-expected', row: null })
  })

  it('each order matches at most one row: two rows for one order', () => {
    const labels = labelRows([row(1, 'buy', 12, 314_000n), row(2, 'buy', 12, 314_000n)], DAYS, [])
    expect(labels.get(1)?.label).toBe('as-expected')
    expect(labels.get(2)).toEqual({ label: 'not-expected', row: null })
    const bare = labelRows([row(3, 'buy', 12, null), row(4, 'buy', 12, null)], DAYS, [])
    expect([bare.get(3)?.label, bare.get(4)?.label]).toEqual(['as-expected', 'differs'])
  })

  it('an exact match wins over an earlier row that only differs', () => {
    const labels = labelRows([row(1, 'buy', 10, 314_000n), row(2, 'buy', 12, 314_000n)], DAYS, [])
    expect(labels.get(2)).toMatchObject({ label: 'as-expected', row: { order: { kind: 'main' } } })
    expect(labels.get(1)).toEqual({ label: 'not-expected', row: null })
  })

  it('rows with an order price take their orders before rows with none, whatever the ids', () => {
    const labels = labelRows([row(1, 'buy', 12, 314_000n), row(2, 'buy', 12, null)], DAYS, [])
    expect(labels.get(1)?.label).toBe('as-expected')
    expect(labels.get(2)?.label).toBe('differs')
    // With the order price row listed second, the exact pass still comes first.
    const swapped = labelRows([row(1, 'buy', 12, null), row(2, 'buy', 12, 314_000n)], DAYS, [])
    expect(swapped.get(2)?.label).toBe('as-expected')
    expect(swapped.get(1)?.label).toBe('differs')
  })

  it('takes the rows in ascending id whatever the order given', () => {
    const labels = labelRows([row(2, 'buy', 12, 314_000n), row(1, 'buy', 12, 314_000n)], DAYS, [])
    expect(labels.get(1)?.label).toBe('as-expected')
    expect(labels.get(2)?.label).toBe('not-expected')
  })

  it('rows of several days are labelled each against its own day', () => {
    const other = '2026-12-08'
    const days = new Map([[A_DAY, checkedDay()], [other, { ...checkedDay([]), date: other, rows: [] }]])
    const labels = labelRows([row(1, 'buy', 12, 314_000n), row(2, 'buy', 12, 314_000n, other)], days, [])
    expect(labels.get(1)?.label).toBe('as-expected')
    expect(labels.get(2)?.label).toBe('not-expected')
  })

  it('no orders: nothing was sent that day, or it cannot be read', () => {
    const none: IbDayExpected = { date: A_DAY, rows: null, checked: true, close: CLOSE, high: null }
    expect(one(row(1, 'buy', 12, 314_000n), new Map([[A_DAY, none]]))).toEqual({ label: 'no-orders', row: null })
    expect(one(row(2, 'buy', 12, null), new Map([[A_DAY, none]]))).toEqual({ label: 'no-orders', row: null })
    // A day that was not asked about at all is a day with no orders.
    expect(one(row(3, 'buy', 12, 314_000n), new Map())).toEqual({ label: 'no-orders', row: null })
  })

  it('not checked yet: orders were sent and no close is stored', () => {
    const waiting: IbDayExpected = { date: A_DAY, rows: null, checked: false, close: null, high: null }
    expect(one(row(1, 'buy', 12, 314_000n), new Map([[A_DAY, waiting]]))).toEqual({ label: 'not-checked', row: null })
    expect(one(row(2, 'sell', 3, null), new Map([[A_DAY, waiting]]))).toEqual({ label: 'not-checked', row: null })
  })

  it('the matched order is answered with its kind', () => {
    expect(one(row(1, 'buy', 12, 314_000n)).row?.order.kind).toBe('main')
    expect(one(row(2, 'sell', 75, 362_000n)).row?.order.kind).toBe('take-profit')
  })
})
