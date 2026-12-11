import { describe, test, expect } from 'bun:test'
import { applyBuyFill, emptyState, type RunState } from '@st/core'
import { heldChoices, mergeableChoices } from '../src/domain/pending-buckets'
import { NO_EVIDENCE, type OrderEvidence } from '../src/domain/order-type'
import type { OrderRow } from '../src/domain/sell-match'

const D = '2026-11-12'
const state = (): RunState => {
  let s = emptyState(10)
  s = applyBuyFill(s, 0, 10, 1_000_000n, 0, '2026-11-01')
  s = applyBuyFill(s, 3, 10, 880_000n, 0, '2026-11-05')
  return s
}
let nextId = 1
const order = (bucketIdx: number, kind: string, limitPrice: bigint, extra: Partial<OrderRow> = {}): OrderRow =>
  ({ id: nextId++, runId: 1, tradeDate: D, kind, bucketIdx, limitPrice, shares: 10, status: 'open', ...extra })
const BOOK = (): OrderRow[] => [
  order(0, 'sell_loc', 1_030_000n), order(0, 'stop_sell', 970_000n),
  order(3, 'sell_loc', 910_000n), order(3, 'stop_sell', 854_000n),
]
const sell = (evidence: OrderEvidence = NO_EVIDENCE, filledOn = D) => ({ side: 'sell' as const, filledOn, evidence })
const TARGET = (orderPrice: bigint | null, orderedShares: number | null = null): OrderEvidence => ({ type: 'target', orderPrice, orderedShares })

describe('heldChoices', () => {
  test('each held bucket carries its buy price, buy date and the fill day\'s target and stop', () => {
    expect(heldChoices(state(), BOOK(), sell())).toEqual([
      { index: 0, shares: 10, buyPrice: 1_000_000n, boughtOn: '2026-11-01', target: 1_030_000n, stop: 970_000n, matchesOrder: false },
      { index: 3, shares: 10, buyPrice: 880_000n, boughtOn: '2026-11-05', target: 910_000n, stop: 854_000n, matchesOrder: false },
    ])
  })

  test('orders of another day, other kinds and finished orders are not shown', () => {
    const orders = [
      order(0, 'sell_loc', 1_030_000n, { tradeDate: '2026-11-11' }),
      order(0, 'stop_sell', 970_000n, { status: 'filled' }),
      order(0, 'market_sell', 0n),
      order(3, 'sell_loc', 910_000n, { status: 'cancelled' }),
    ]
    expect(heldChoices(state(), orders, sell()).map((c) => [c.index, c.target, c.stop])).toEqual([[0, null, null], [3, null, null]])
  })

  test('a stale order is shown; an open one wins over a stale one, then the later order', () => {
    const orders = [
      order(0, 'sell_loc', 1_020_000n, { status: 'stale' }),
      order(0, 'sell_loc', 1_030_000n),
      order(0, 'sell_loc', 1_040_000n),
      order(3, 'stop_sell', 854_000n, { status: 'stale' }),
    ]
    expect(heldChoices(state(), orders, sell()).map((c) => [c.index, c.target, c.stop])).toEqual([[0, 1_040_000n, null], [3, null, 854_000n]])
  })

  test('without an order read there is no order data and no match', () => {
    expect(heldChoices(state(), null, sell(TARGET(1_030_000n))).map((c) => [c.target, c.stop, c.matchesOrder])).toEqual([[null, null, false], [null, null, false]])
  })

  test('a force-sell bucket is listed and an empty one is not', () => {
    const s = state()
    s.buckets[3]!.state = 'force_sell'
    expect(heldChoices(s, [], sell()).map((c) => c.index)).toEqual([0, 3])
  })

  test('the order price marks the bucket whose target it is', () => {
    expect(heldChoices(state(), BOOK(), sell(TARGET(910_000n))).map((c) => c.matchesOrder)).toEqual([false, true])
  })

  test('a stop-market price of zero is not a price to match; the ordered shares are', () => {
    const orders = [...BOOK(), order(3, 'stop_sell', 854_000n, { shares: 7 })]
    const ev: OrderEvidence = { type: 'stop', orderPrice: 0n, orderedShares: 7 }
    expect(heldChoices(state(), orders, sell(ev)).map((c) => c.matchesOrder)).toEqual([false, true])
  })

  test('the typed kind decides which orders can match', () => {
    const ev: OrderEvidence = { type: 'stop', orderPrice: 910_000n, orderedShares: null }
    expect(heldChoices(state(), BOOK(), sell(ev)).map((c) => c.matchesOrder)).toEqual([false, false])
  })

  test('the order price and the ordered shares must both fit one order', () => {
    const orders = [order(0, 'sell_loc', 1_030_000n, { shares: 4 }), order(3, 'sell_loc', 910_000n, { shares: 10 })]
    expect(heldChoices(state(), orders, sell(TARGET(1_030_000n, 10))).map((c) => c.matchesOrder)).toEqual([false, false])
    expect(heldChoices(state(), orders, sell(TARGET(1_030_000n, 4))).map((c) => c.matchesOrder)).toEqual([true, false])
  })

  test('nothing is marked when the evidence fits every bucket of several, or carries nothing to match', () => {
    expect(heldChoices(state(), BOOK(), sell(TARGET(null, 10))).map((c) => c.matchesOrder)).toEqual([false, false])
    expect(heldChoices(state(), BOOK(), sell()).map((c) => c.matchesOrder)).toEqual([false, false])
  })

  test('a lone held bucket that fits is marked', () => {
    const s = applyBuyFill(emptyState(10), 2, 10, 1_000_000n, 0, '2026-11-01')
    expect(heldChoices(s, [order(2, 'sell_loc', 1_030_000n)], sell(TARGET(null, 10))).map((c) => c.matchesOrder)).toEqual([true])
  })

  test('a buy row has no order data', () => {
    expect(heldChoices(state(), BOOK(), { side: 'buy', filledOn: D, evidence: TARGET(910_000n) }).map((c) => [c.target, c.stop, c.matchesOrder])).toEqual([[null, null, false], [null, null, false]])
  })
})

describe('mergeableChoices', () => {
  test('lists the mergeable buckets with their buy price and date only', () => {
    const s = state()
    s.buckets[3]!.state = 'force_sell'
    expect(mergeableChoices(s)).toEqual([
      { index: 0, shares: 10, buyPrice: 1_000_000n, boughtOn: '2026-11-01', target: null, stop: null, matchesOrder: false },
    ])
  })
})
