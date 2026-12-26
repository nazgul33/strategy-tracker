import { test, expect } from 'bun:test'
import { seededPoolCents } from '../src/mr-seed-pool'
import { emptyState, applyBuyFill } from '../src/mr-fills'
import { parseUsd } from '../src/money'

function bookedCost(shares: number, buyPrice: string): number {
  const s = emptyState(1)
  s.cashCents = 1_000_000
  return 1_000_000 - applyBuyFill(s, 0, shares, parseUsd(buyPrice), 0).cashCents
}

test('one bucket: cost is what applyBuyFill deducts, pool is cash plus cost', () => {
  const out = seededPoolCents({ cashCents: 100_000, buckets: [{ shares: 10, buyPrice: '12.3456' }] })
  const cost = bookedCost(10, '12.3456')
  expect(cost).toBeGreaterThan(0)
  expect(out.costCents).toBe(cost)
  expect(out.poolCents).toBe(100_000 + cost)
})

test('cash only: the pool is the cash and the cost is zero', () => {
  expect(seededPoolCents({ cashCents: 250_000, buckets: [] })).toEqual({ poolCents: 250_000, costCents: 0 })
})

test('two buckets: the cost is the sum of each booking', () => {
  const out = seededPoolCents({
    cashCents: 50_000,
    buckets: [
      { shares: 10, buyPrice: '12.3456' },
      { shares: 7, buyPrice: '33.3333' },
    ],
  })
  const cost = bookedCost(10, '12.3456') + bookedCost(7, '33.3333')
  expect(out.costCents).toBe(cost)
  expect(out.poolCents).toBe(50_000 + cost)
})
