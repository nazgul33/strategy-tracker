import { describe, test, expect } from 'bun:test'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { sentOrdersOf } from '../src/domain/ib/sent-orders'
import type { IbSentRow } from '../src/domain/ib/repo-types'

const orders = (shares: number) => JSON.stringify([{ side: 'buy', type: 'loc', kind: 'main', price: '1000000', shares, remarks: [] }])
const row = (id: number, tradeDate: string, sentAt: number, ordersJson: string, cycleSeq: number | null = 1): IbSentRow => ({ id, tradeDate, ordersJson, cycleSeq, sentAt, delivery: null })
const buy = (shares: number): IbOrder => ({ side: 'buy', type: 'loc', kind: 'main', price: 1_000_000n, shares, remarks: [] })

describe('sentOrdersOf', () => {
  test('a day keeps the orders of its newest row and lists every row of the day, ascending id', () => {
    const sent = sentOrdersOf([row(1, '2026-12-03', 100, orders(1)), row(3, '2026-12-03', 300, orders(3), 2), row(2, '2026-12-04', 200, orders(2))])
    expect(sent).toEqual([
      {
        tradeDate: '2026-12-03', cycleSeq: 2, orders: [buy(3)],
        rows: [{ id: 1, sentAt: 100, cycleSeq: 1, orders: [buy(1)], delivery: null }, { id: 3, sentAt: 300, cycleSeq: 2, orders: [buy(3)], delivery: null }],
      },
      { tradeDate: '2026-12-04', cycleSeq: 1, orders: [buy(2)], rows: [{ id: 2, sentAt: 200, cycleSeq: 1, orders: [buy(2)], delivery: null }] },
    ])
  })

  test('rows given in any order are listed by id', () => {
    const [day] = sentOrdersOf([row(5, '2026-12-03', 500, orders(5)), row(2, '2026-12-03', 200, orders(2)), row(4, '2026-12-03', 200, orders(4))])
    expect(day!.rows.map((r) => r.id)).toEqual([2, 4, 5])
    expect(day!.orders).toEqual([buy(5)])
  })

  test("a row whose orders are not a list has orders null in rows and does not make the day's other rows null", () => {
    const [day] = sentOrdersOf([row(1, '2026-12-03', 100, orders(1)), row(2, '2026-12-03', 200, '{"orders":[]}'), row(3, '2026-12-03', 300, orders(3))])
    expect(day!.rows.map((r) => r.orders)).toEqual([[buy(1)], null, [buy(3)]])
    expect(day!.orders).toEqual([buy(3)])
    const [newestBad] = sentOrdersOf([row(1, '2026-12-03', 100, orders(1)), row(2, '2026-12-03', 200, 'not json')])
    expect(newestBad!.orders).toBeNull()
    expect(newestBad!.rows.map((r) => r.orders)).toEqual([[buy(1)], null])
  })
})
