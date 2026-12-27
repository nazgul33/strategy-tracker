import { test, expect } from 'bun:test'
import { emptyState, applyBuyFill, applySellFill, advanceDay } from '../src/mr-fills'

test('advanceDay turns a bucket to force_sell once its age passes maxAgeDays, 20 by default', () => {
  const s = emptyState(1)
  const b = applyBuyFill(s, 0, 10, 1000000n, 0)
  let cur: any = b
  for (let i = 0; i < 20; i++) cur = advanceDay(cur)
  expect(cur.buckets[0].state).toBe('held')
  expect(cur.ages[0]).toBe(20)
  cur = advanceDay(cur)
  expect(cur.buckets[0].state).toBe('force_sell')
  expect(cur.ages[0]).toBe(21)
  // empty bucket no age
  const e = emptyState(1)
  const e2 = advanceDay(e)
  expect(e2.ages[0]).toBeUndefined()
  // input not mutated
  expect(b.buckets[0].state).toBe('held')

  // custom small threshold: flip when age > 2
  let low: any = applyBuyFill(s, 0, 10, 1000000n, 0)
  low = advanceDay(low, 2)
  expect(low.buckets[0].state).toBe('held')
  expect(low.ages[0]).toBe(1)
  low = advanceDay(low, 2)
  expect(low.buckets[0].state).toBe('held')
  expect(low.ages[0]).toBe(2)
  low = advanceDay(low, 2)
  expect(low.buckets[0].state).toBe('force_sell')
  expect(low.ages[0]).toBe(3)
  // custom large threshold: no flip at the default-20 boundary
  let big: any = applyBuyFill(s, 0, 10, 1000000n, 0)
  for (let i = 0; i < 21; i++) big = advanceDay(big, 30)
  expect(big.buckets[0].state).toBe('held')
  expect(big.ages[0]).toBe(21)
})

test('force_sell partial preserves', () => {
  const s = emptyState(1)
  const b = applyBuyFill(s, 0, 10, 1000000n, 0)
  let cur: any = b
  for (let i = 0; i < 21; i++) cur = advanceDay(cur)
  const out = applySellFill(cur, 0, 3, 1000000n, 0)
  expect(out.buckets[0].state).toBe('force_sell')
  expect(out.buckets[0].shares).toBe(7)
  // age preserved
  expect(out.ages[0]).toBe(21)
  // selling the rest clears it
  expect(applySellFill(out, 0, 7, 1000000n, 0, '2026-02-05').ages[0]).toBeUndefined()
})
