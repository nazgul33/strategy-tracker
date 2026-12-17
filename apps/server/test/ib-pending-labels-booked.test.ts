import { describe, expect, it } from 'bun:test'
import { ibAssumeDay } from '@st/strategies/infinite-buying'
import { labelRows, type IbDayExpected } from '../src/domain/ib/pending-labels'
import { A_DAY, A_NEXT, DAY_ORDERS, order } from './ib-assumed-fixture'

type Row = Parameters<typeof labelRows>[0][number]
type Booked = Parameters<typeof labelRows>[2][number]

const dayOf = (orders = DAY_ORDERS, close = 310_200n, high: bigint | null = 318_000n): IbDayExpected =>
  ({ date: A_DAY, rows: ibAssumeDay(orders, close, high), checked: true, close, high })
// The fixture day: the close of $31.02 fills the main buy LOC 12 @ 31.40 only (the average buy @ 30.55 and the quarter sell stay unfilled).
const DAYS = new Map([[A_DAY, dayOf()]])
// A close of $30.00 fills both buys: the main buy @ 31.40 and the average buy @ 30.55.
const BOTH_BUYS = new Map([[A_DAY, dayOf(DAY_ORDERS, 300_000n)]])
// A close of $29.00 fills both ladder buys.
const LADDER = [order('buy', 'loc', 'ladder', 300_000n, 3), order('buy', 'loc', 'ladder', 295_000n, 3)]
const LADDER_DAYS = new Map([[A_DAY, dayOf(LADDER, 290_000n, null)]])

const row = (id: number, side: 'buy' | 'sell', shares: number, orderPrice: bigint | null, filledOn = A_DAY): Row => ({ id, side, shares, orderPrice, filledOn })
const fill = (id: number, side: 'buy' | 'sell', orderKind: string | null, orderPrice: bigint | null, filledOn = A_DAY, shares = 12): Booked =>
  ({ id, side, filledOn, orderKind, orderPrice, shares, price: 300_000n, source: 'manual' as const })
const labelOf = (rows: Row[], booked: Booked[], days = DAYS) => {
  const out = labelRows(rows, days, booked)
  return rows.map((r) => [r.id, out.get(r.id)!.label, out.get(r.id)!.row?.order.kind ?? null, out.get(r.id)!.row?.order.price ?? null] as const)
}

describe('labels take the booked fills of the day into account', () => {
  it('a booked fill with a kind and an order price answers that order: a row for it is already booked', () => {
    const booked = [fill(1, 'buy', 'main', 314_000n)]
    expect(labelRows([row(1, 'buy', 12, 314_000n)], DAYS, booked).get(1)).toMatchObject({ label: 'already-booked', row: { order: { kind: 'main', price: 314_000n }, outcome: 'filled' } })
    // The same row with no order price: the answered order is taken, so it takes the free average order of its shares (not filled) instead.
    expect(labelRows([row(2, 'buy', 12, null)], DAYS, booked).get(2)).toMatchObject({ label: 'differs', row: { order: { kind: 'average' } } })
  })

  it('a booked fill with a kind and no order price answers the first order of its side and kind', () => {
    const booked = [fill(1, 'buy', 'ladder', null)]
    expect(labelOf([row(1, 'buy', 3, 300_000n), row(2, 'buy', 3, 295_000n)], booked, LADDER_DAYS)).toEqual([
      [1, 'already-booked', 'ladder', 300_000n], [2, 'as-expected', 'ladder', 295_000n],
    ])
  })

  it('a booked fill with no order kind answers nothing: the row stays as expected', () => {
    expect(labelOf([row(1, 'buy', 12, 314_000n), row(2, 'buy', 12, null)], [fill(1, 'buy', null, null), fill(2, 'buy', null, 314_000n)]))
      .toEqual([[1, 'as-expected', 'main', 314_000n], [2, 'differs', 'average', 305_500n]])
  })

  it('two 12-share buys with no order price, the first booked as main: the second is labelled on the average order', () => {
    const rows = [row(1, 'buy', 12, null), row(2, 'buy', 12, null)]
    expect(labelOf(rows, [], BOTH_BUYS)).toEqual([[1, 'as-expected', 'main', 314_000n], [2, 'as-expected', 'average', 305_500n]])
    // One of them is booked as main: the main order is answered, so the row left takes the average order, not the main one again.
    expect(labelOf([rows[1]!], [fill(1, 'buy', 'main', null)], BOTH_BUYS)).toEqual([[2, 'as-expected', 'average', 305_500n]])
    // The other one is booked, as average: the average order is answered, and the row left takes the main order.
    expect(labelOf([rows[1]!], [fill(1, 'buy', 'average', null)], BOTH_BUYS)).toEqual([[2, 'as-expected', 'main', 314_000n]])
    // Both are booked: nothing is left to be expected.
    expect(labelOf([row(3, 'buy', 12, null)], [fill(1, 'buy', 'main', null), fill(2, 'buy', 'average', null)], BOTH_BUYS)).toEqual([[3, 'already-booked', 'main', 314_000n]])
  })

  it('two booked fills of one kind answer two orders, each its own', () => {
    const booked = [fill(1, 'buy', 'ladder', null), fill(2, 'buy', 'ladder', null)]
    expect(labelOf([row(1, 'buy', 3, 300_000n), row(2, 'buy', 3, 295_000n)], booked, LADDER_DAYS)).toEqual([
      [1, 'already-booked', 'ladder', 300_000n], [2, 'already-booked', 'ladder', 295_000n],
    ])
    // A third fill of that kind answers nothing more: the row for neither order is expected again.
    expect(labelOf([row(3, 'buy', 3, 295_000n)], [...booked, fill(3, 'buy', 'ladder', null)], LADDER_DAYS)).toEqual([[3, 'already-booked', 'ladder', 295_000n]])
  })

  it('a fill answers an order by its kind and, when it has one, its order price', () => {
    const booked = [fill(1, 'buy', 'ladder', 295_000n)]
    expect(labelOf([row(1, 'buy', 3, 300_000n), row(2, 'buy', 3, 295_000n)], booked, LADDER_DAYS)).toEqual([
      [1, 'as-expected', 'ladder', 300_000n], [2, 'already-booked', 'ladder', 295_000n],
    ])
  })

  it('an answered order labels every row that would match it as already booked', () => {
    const labels = labelOf([row(1, 'buy', 12, 314_000n), row(2, 'buy', 12, 314_000n)], [fill(1, 'buy', 'main', 314_000n)])
    expect(labels).toEqual([[1, 'already-booked', 'main', 314_000n], [2, 'already-booked', 'main', 314_000n]])
  })

  it('a row that differs on an answered order is already booked, not differs', () => {
    expect(labelOf([row(1, 'buy', 10, 314_000n)], [])).toEqual([[1, 'differs', 'main', 314_000n]])
    expect(labelOf([row(1, 'buy', 10, 314_000n)], [fill(1, 'buy', 'main', 314_000n)])).toEqual([[1, 'already-booked', 'main', 314_000n]])
    // An answered order that was assumed not filled still answers a row with its price.
    expect(labelOf([row(1, 'buy', 12, 305_500n)], [fill(1, 'buy', 'average', 305_500n)])).toEqual([[1, 'already-booked', 'average', 305_500n]])
  })

  it('a row that matches no answered order is not expected; a row with no order price takes a free order of its shares instead', () => {
    expect(labelOf([row(1, 'buy', 5, 308_000n), row(2, 'sell', 25, null)], [fill(1, 'buy', 'main', 314_000n)])).toEqual([
      [1, 'not-expected', null, null], [2, 'differs', 'quarter', 331_000n],
    ])
  })

  it('booked fills of another day, and of another side, answer nothing here', () => {
    const other = new Map([[A_DAY, dayOf()], [A_NEXT, { ...dayOf(), date: A_NEXT }]])
    expect(labelOf([row(1, 'buy', 12, 314_000n)], [fill(1, 'buy', 'main', 314_000n, A_NEXT)], other)).toEqual([[1, 'as-expected', 'main', 314_000n]])
    expect(labelOf([row(1, 'buy', 12, 314_000n)], [fill(1, 'sell', 'main', 314_000n)])).toEqual([[1, 'as-expected', 'main', 314_000n]])
  })

  it('booked fills do not matter on a day with no orders or not checked yet', () => {
    const none = new Map([[A_DAY, { date: A_DAY, rows: null, checked: true, close: 310_200n, high: null }]])
    const unchecked = new Map([[A_DAY, { date: A_DAY, rows: null, checked: false, close: null, high: null }]])
    const booked = [fill(1, 'buy', 'main', 314_000n)]
    expect(labelOf([row(1, 'buy', 12, 314_000n)], booked, none)).toEqual([[1, 'no-orders', null, null]])
    expect(labelOf([row(1, 'buy', 12, 314_000n)], booked, unchecked)).toEqual([[1, 'not-checked', null, null]])
  })
})
