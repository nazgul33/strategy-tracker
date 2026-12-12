import { describe, test, expect } from 'bun:test'
import { computeOrders, sellLimit, buyLimit, stopPrice, sellTarget } from '@st/strategies'
import { emptyState } from '@st/core'
import type { Bucket, Run } from '@st/core'
import { parseUsd } from '@st/core/money'

function makeRun(): Run {
  return { id: 1, name: 'r', ticker: 'X', strategyKey: 'mean-reversion', costPpm: 200, buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0, poolCents: 1_000_000, status: 'active' }
}

function mkBucket(index: number, state: Bucket['state'], shares: number, buyPrice: bigint, filledOn: string): Bucket {
  return { index, state, shares, buyPrice, buyFeeCents: 0, filledOn }
}

describe('buyLimit', () => {
  test('default gap keeps close - $0.01, cent-rounded', () => {
    expect(buyLimit(parseUsd('34.56'), 0)).toBe(parseUsd('34.55'))
    expect(buyLimit(parseUsd('34.5678'), 0)).toBe(parseUsd('34.56')) // ceil(34.5578)
  })
  test('percent gap below close, ceiling to cents', () => {
    expect(buyLimit(parseUsd('100'), 5_000)).toBe(parseUsd('99.50')) // 0.5%
    expect(buyLimit(parseUsd('34.5678'), 5_000)).toBe(parseUsd('34.40')) // ceil(34.394961)
    expect(buyLimit(parseUsd('0.01'), 50_000)).toBe(parseUsd('0.01')) // ceil(0.0095): sub-cent floors back up to 1¢
  })
  test('edges: 0 and 100 percent', () => {
    expect(buyLimit(parseUsd('10'), 1_000_000)).toBe(0n)
  })
})

describe('sellLimit', () => {
  test('default gap keeps legacy sellTarget exactly', () => {
    expect(sellLimit(parseUsd('33.43'), 200, 100, 0)).toBe(sellTarget(parseUsd('33.43'), 200, 100n))
  })
  test('percent gap above buy price, truncate to cents', () => {
    expect(sellLimit(parseUsd('100'), 200, 100, 10_000)).toBe(parseUsd('101'))
    expect(sellLimit(parseUsd('33.43'), 200, 100, 300_000)).toBe(parseUsd('43.45')) // 43.459 → 43.45
  })
  test('edges: 100 percent doubles buy price', () => {
    expect(sellLimit(parseUsd('12.34'), 200, 100, 1_000_000)).toBe(parseUsd('24.68'))
  })
})

describe('computeOrders with gaps', () => {
  test('buy and sell_loc prices follow run gaps', () => {
    const run = { ...makeRun(), buyGapPpm: 10_000, sellGapPpm: 200_000 } // 1% below close, 20% above buy
    const state = emptyState(10)
    state.buckets[0] = mkBucket(0, 'held', 100, parseUsd('90'), '2026-11-02')
    const plan = computeOrders(run, state, { lastClose: parseUsd('100') })
    expect(plan.orders.find(o => o.kind === 'buy_loc')?.limitPrice).toBe(parseUsd('99'))       // 100 × 0.99
    expect(plan.orders.find(o => o.kind === 'sell_loc')?.limitPrice).toBe(parseUsd('108'))     // 90 × 1.20
  })
  test('unset gaps keep legacy prices', () => {
    const state = emptyState(10)
    state.buckets[0] = mkBucket(0, 'held', 100, parseUsd('90'), '2026-11-02')
    const plan = computeOrders(makeRun(), state, { lastClose: parseUsd('100') })
    expect(plan.orders.find(o => o.kind === 'buy_loc')?.limitPrice).toBe(parseUsd('99.99'))
    expect(plan.orders.find(o => o.kind === 'sell_loc')?.limitPrice).toBe(sellTarget(parseUsd('90'), 200, 100n))
  })
})

describe('stopPrice', () => {
  test('0 ppm means off', () => {
    expect(stopPrice(1_000_000n, 0)).toBeNull()
  })
  test('floors to the cent', () => {
    // 34.5678 USD = 345678n; 3.5% below = 333579.27 → floor to cent = 333500n
    expect(stopPrice(345678n, 35_000)).toBe(333500n)
  })
  test('exact cent is a no-op', () => {
    expect(stopPrice(1_000_000n, 100_000)).toBe(900000n) // 100.00 − 10% = 90.00
  })
  test('50% cap edge', () => {
    expect(stopPrice(1_000_000n, 500_000)).toBe(500000n)
  })
})

describe('computeOrders with cut-loss', () => {
  const runWith = (over: Partial<Run>): Run => ({ ...makeRun(), ...over })
  const heldBuyPrice0 = parseUsd('100')
  const heldShares0 = 7
  const stateWithHeld = () => {
    const s = emptyState(10)
    s.buckets[0] = mkBucket(0, 'held', heldShares0, heldBuyPrice0, '2026-11-02')
    s.buckets[1] = mkBucket(1, 'held', 4, parseUsd('90'), '2026-11-03')
    s.ages[0] = 3
    s.ages[1] = 2
    return s
  }
  const lastClose = parseUsd('100')

  test('cutLossPpm 0 plans exactly as before — no stop_sell, no notice', () => {
    const plan = computeOrders(runWith({ cutLossPpm: 0 }), stateWithHeld(), { lastClose })
    expect(plan.orders.filter((o) => o.kind === 'stop_sell')).toEqual([])
    expect(plan.notices.map((n) => n.code)).not.toContain('cut-loss-immediate')
  })

  test('one stop_sell per held bucket, trigger below buy price, shares match', () => {
    const state = stateWithHeld()
    const plan = computeOrders(runWith({ cutLossPpm: 35_000 }), state, { lastClose })
    const stops = plan.orders.filter((o) => o.kind === 'stop_sell')
    expect(stops.map((o) => o.bucketIndex)).toEqual([0, 1])
    expect(stops[0]!.limitPrice).toBe(stopPrice(heldBuyPrice0, 35_000)!)
    expect(stops[0]!.limitPrice).toBe(parseUsd('96.50'))
    expect(stops[0]!.limitPrice < heldBuyPrice0).toBe(true)
    expect(stops[0]!.shares).toBe(heldShares0)
    expect(stops[0]!.ageDays).toBe(state.ages[0])
    expect(stops[1]!.limitPrice).toBe(parseUsd('86.85')) // 90 × 0.965
    expect(stops[1]!.shares).toBe(4)
    expect(stops[1]!.ageDays).toBe(2)
  })

  test('each stop_sell follows its own bucket sell_loc', () => {
    const kinds = computeOrders(runWith({ cutLossPpm: 35_000 }), stateWithHeld(), { lastClose })
      .orders.map((o) => `${o.kind}:${o.bucketIndex}`)
    expect(kinds).toEqual(['buy_loc:2', 'sell_loc:0', 'stop_sell:0', 'sell_loc:1', 'stop_sell:1'])
  })

  test('force_sell buckets get no stop', () => {
    const state = stateWithHeld()
    state.buckets[1]!.state = 'force_sell'
    const plan = computeOrders(runWith({ cutLossPpm: 35_000 }), state, { lastClose })
    expect(plan.orders.filter((o) => o.kind === 'stop_sell').map((o) => o.bucketIndex)).toEqual([0])
    expect(plan.orders.filter((o) => o.bucketIndex === 1).map((o) => o.kind)).toEqual(['market_sell'])
  })

  test('notices cut-loss-immediate when a trigger is at or above lastClose', () => {
    const plan = computeOrders(runWith({ cutLossPpm: 35_000 }), stateWithHeld(), { lastClose: 100n })
    expect(plan.notices).toContainEqual({ code: 'cut-loss-immediate', params: { n: 2 } })
  })

  test('notice counts only triggers at or above lastClose; boundary is inclusive', () => {
    // triggers: bucket 0 = 96.50, bucket 1 = 86.85
    const atBoundary = computeOrders(runWith({ cutLossPpm: 35_000 }), stateWithHeld(), { lastClose: parseUsd('96.50') })
    expect(atBoundary.notices).toContainEqual({ code: 'cut-loss-immediate', params: { n: 1 } })
    const justBelow = computeOrders(runWith({ cutLossPpm: 35_000 }), stateWithHeld(), { lastClose: parseUsd('96.51') })
    expect(justBelow.notices.map((n) => n.code)).not.toContain('cut-loss-immediate')
  })

  test('force_sell buckets are not counted in the immediate notice', () => {
    const state = stateWithHeld()
    state.buckets[1]!.state = 'force_sell'
    const plan = computeOrders(runWith({ cutLossPpm: 35_000 }), state, { lastClose: 100n })
    expect(plan.notices).toContainEqual({ code: 'cut-loss-immediate', params: { n: 1 } })
  })

  test('stops are re-planned from scratch every call and do not mutate state', () => {
    const state = stateWithHeld()
    const snapshot = structuredClone(state)
    const run = runWith({ cutLossPpm: 35_000 })
    const a = computeOrders(run, state, { lastClose })
    const b = computeOrders(run, state, { lastClose })
    expect(b).toEqual(a)
    expect(state).toEqual(snapshot)
  })
})
