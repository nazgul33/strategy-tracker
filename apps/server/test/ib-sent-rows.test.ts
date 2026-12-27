import { describe, test, expect } from 'bun:test'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { ordersOf, sentOrdersOf } from '../src/domain/ib/sent-orders'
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

describe('ordersOf', () => {
  const dto = (over: Record<string, unknown> = {}) => ({ side: 'buy', type: 'loc', kind: 'main', price: '1000000', shares: 3, remarks: [], ...over })
  const unreadable: [string, unknown][] = [
    ['broken JSON', '[{"side":"buy"'],
    ['orders that are not a list', { orders: [] }],
    ['an item that is not an object', [null]],
    ['an unknown side', [dto({ side: 'short' })]],
    ['an unknown order type', [dto({ type: 'stop' })]],
    ['an unknown order kind', [dto({ kind: 'bonus' })]],
    ['no shares', [dto({ shares: 0 })]],
    ['a share count written as text', [dto({ shares: '3' })]],
    ['a price with a decimal point', [dto({ price: '100.5' })]],
    ['a negative price', [dto({ price: '-100' })]],
    ['an empty price', [dto({ price: '' })]],
    ['a price that is a number', [dto({ price: 1_000_000 })]],
    ['a missing price', [{ side: 'buy', type: 'loc', kind: 'main', shares: 3, remarks: [] }]],
    ['remarks that are not a list', [dto({ remarks: 'big-number' })]],
    ['an unknown remark', [dto({ remarks: ['big-number', 'late'] })]],
    ['one bad item (a float share count) after a good one', [dto(), dto({ shares: 2.5 })]],
    ['a LOC order with no price', [dto({ price: null })]],
    ['a MOC order with a price', [dto({ side: 'sell', type: 'moc', kind: 'quarter' })]],
  ]

  test('a row whose orders cannot be read gives null', () => {
    expect(ordersOf(JSON.stringify([dto()]))).not.toBeNull()
    for (const [what, orders] of unreadable) expect([what, ordersOf(typeof orders === 'string' ? orders : JSON.stringify(orders))]).toEqual([what, null])
  })
})
