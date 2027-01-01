import { describe, test, expect } from 'bun:test'
import { ordersOf } from '../src/domain/ib/sent-orders'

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
