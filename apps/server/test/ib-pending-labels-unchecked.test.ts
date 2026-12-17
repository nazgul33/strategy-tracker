import { describe, expect, it } from 'bun:test'
import { ibAssumeDay } from '@st/strategies/infinite-buying'
import { labelRows, type IbDayExpected } from '../src/domain/ib/pending-labels'
import { A_DAY, DAY_ORDERS, order } from './ib-assumed-fixture'

type Row = Parameters<typeof labelRows>[0][number]
type Booked = Parameters<typeof labelRows>[2][number]

const row = (id: number, side: 'buy' | 'sell', shares: number, orderPrice: bigint | null): Row => ({ id, side, shares, orderPrice, filledOn: A_DAY })
const fill = (id: number, side: 'buy' | 'sell', orderKind: string | null, orderPrice: bigint | null): Booked =>
  ({ id, side, filledOn: A_DAY, orderKind, orderPrice, shares: 12, price: 300_000n, source: 'manual' as const })
const unchecked = (orders = DAY_ORDERS): IbDayExpected => ({ date: A_DAY, rows: null, checked: false, close: null, high: null, orders })
const labelOf = (rows: Row[], booked: Booked[] = [], day = unchecked()) => {
  const out = labelRows(rows, new Map([[A_DAY, day]]), booked)
  return rows.map((r) => [r.id, out.get(r.id)!.label, out.get(r.id)!.row?.order.kind ?? null, out.get(r.id)!.row?.order.price ?? null] as const)
}

describe('rows of a day not checked yet', () => {
  it('stay not checked, and a row with an order price takes the sent order of its side with that price, with no outcome', () => {
    const out = labelRows([row(1, 'buy', 12, 314_000n)], new Map([[A_DAY, unchecked()]]), [])
    expect(out.get(1)).toEqual({ label: 'not-checked', row: { order: DAY_ORDERS[0]!, outcome: null, fillPrice: null } })
    expect(labelOf([row(1, 'buy', 5, 305_500n), row(2, 'sell', 3, 999_000n)])).toEqual([[1, 'not-checked', 'average', 305_500n], [2, 'not-checked', null, null]])
  })

  it('prefer the order with the row\'s shares among orders at one price, and match each order once', () => {
    const ladder = [order('buy', 'loc', 'ladder', 300_000n, 3), order('buy', 'loc', 'ladder', 300_000n, 5)]
    expect(labelOf([row(1, 'buy', 5, 300_000n), row(2, 'buy', 5, 300_000n), row(3, 'buy', 9, 300_000n)], [], unchecked(ladder))).toEqual([
      [1, 'not-checked', 'ladder', 300_000n], [2, 'not-checked', 'ladder', 300_000n], [3, 'not-checked', null, null],
    ])
  })

  it('a sell with no order price takes the take-profit order when its shares equal the row\'s; a buy, other shares and a taken order give none', () => {
    expect(labelOf([row(1, 'sell', 75, null), row(2, 'sell', 75, null), row(3, 'sell', 74, null), row(4, 'buy', 75, null)])).toEqual([
      [1, 'not-checked', 'take-profit', 362_000n], [2, 'not-checked', null, null], [3, 'not-checked', null, null], [4, 'not-checked', null, null],
    ])
    // A row with an order price takes its order first, so the bare sell does not.
    expect(labelOf([row(1, 'sell', 75, null), row(2, 'sell', 75, 362_000n)])).toEqual([[1, 'not-checked', null, null], [2, 'not-checked', 'take-profit', 362_000n]])
  })

  it('leave out the orders that booked fills answer', () => {
    expect(labelOf([row(1, 'buy', 12, 314_000n)], [fill(1, 'buy', 'main', null)])).toEqual([[1, 'not-checked', null, null]])
    expect(labelOf([row(1, 'sell', 75, null)], [fill(1, 'sell', 'take-profit', null)])).toEqual([[1, 'not-checked', null, null]])
    // A fill with no kind answers none.
    expect(labelOf([row(1, 'buy', 12, 314_000n)], [fill(1, 'buy', null, null)])).toEqual([[1, 'not-checked', 'main', 314_000n]])
  })

  it('without the orders that were sent name none', () => {
    const bare: IbDayExpected = { date: A_DAY, rows: null, checked: false, close: null, high: null }
    expect(labelOf([row(1, 'buy', 12, 314_000n), row(2, 'sell', 75, null)], [], bare)).toEqual([[1, 'not-checked', null, null], [2, 'not-checked', null, null]])
  })
})

describe('the take-profit pass on a checked day', () => {
  // The close of $31.02 fills the main buy only; the day's high of $31.80 does not reach the take-profit limit at $36.20.
  const checked: IbDayExpected = { date: A_DAY, rows: ibAssumeDay(DAY_ORDERS, 310_200n, 318_000n), checked: true, close: 310_200n, high: 318_000n }

  it('gives a row with no order price and the take-profit shares the take-profit order, whatever its outcome', () => {
    const out = labelRows([row(1, 'sell', 75, null)], new Map([[A_DAY, checked]]), [])
    expect(out.get(1)).toMatchObject({ label: 'differs', row: { order: { kind: 'take-profit' }, outcome: 'uncertain' } })
  })

  it('leaves other shares, a buy, a row with an order price and an answered order as they were', () => {
    expect(labelOf([row(1, 'sell', 74, null), row(2, 'buy', 75, null)], [], checked)).toEqual([[1, 'not-expected', null, null], [2, 'not-expected', null, null]])
    expect(labelOf([row(1, 'sell', 75, 999_000n)], [], checked)).toEqual([[1, 'not-expected', null, null]])
    // The take-profit is answered by a booked fill: the row is for that fill.
    expect(labelOf([row(1, 'sell', 75, null)], [fill(1, 'sell', 'take-profit', null)], checked)).toEqual([[1, 'already-booked', 'take-profit', 362_000n]])
  })

  it('does not take the order a row with its price took', () => {
    expect(labelOf([row(1, 'sell', 75, null), row(2, 'sell', 75, 362_000n)], [], checked)).toEqual([[1, 'not-expected', null, null], [2, 'differs', 'take-profit', 362_000n]])
  })
})
