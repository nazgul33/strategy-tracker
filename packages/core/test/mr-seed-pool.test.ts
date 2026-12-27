import { test, expect } from 'bun:test'
import { seededPoolCents } from '../src/mr-seed-pool'
import { emptyState, applyBuyFill } from '../src/mr-fills'
import { parseUsd } from '../src/money'

function bookedCost(shares: number, buyPrice: string): number {
  const s = emptyState(1)
  s.cashCents = 1_000_000
  return 1_000_000 - applyBuyFill(s, 0, shares, parseUsd(buyPrice), 0).cashCents
}

test('the cost is the sum of what applyBuyFill deducts for each bucket, the pool is cash plus cost; cash only costs nothing', () => {
  const out = seededPoolCents({ cashCents: 100_000, buckets: [{ shares: 10, buyPrice: '12.3456' }] })
  const cost = bookedCost(10, '12.3456')
  expect(cost).toBeGreaterThan(0)
  expect(out.costCents).toBe(cost)
  expect(out.poolCents).toBe(100_000 + cost)

  expect(seededPoolCents({ cashCents: 250_000, buckets: [] })).toEqual({ poolCents: 250_000, costCents: 0 })

  const two = seededPoolCents({
    cashCents: 50_000,
    buckets: [
      { shares: 10, buyPrice: '12.3456' },
      { shares: 7, buyPrice: '33.3333' },
    ],
  })
  const sum = bookedCost(10, '12.3456') + bookedCost(7, '33.3333')
  expect(two.costCents).toBe(sum)
  expect(two.poolCents).toBe(50_000 + sum)
})
