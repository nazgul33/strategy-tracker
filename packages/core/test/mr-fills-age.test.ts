import { test, expect } from 'bun:test'
import { emptyState, applyBuyFill, applySellFill, advanceDay } from '../src/mr-fills'

test('advanceDay 20/21', () => {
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

test('advanceDay honors custom maxAgeDays', () => {
  const s = emptyState(1)
  // custom small threshold: flip when age > 2
  let cur: any = applyBuyFill(s, 0, 10, 1000000n, 0)
  cur = advanceDay(cur, 2)
  expect(cur.buckets[0].state).toBe('held')
  expect(cur.ages[0]).toBe(1)
  cur = advanceDay(cur, 2)
  expect(cur.buckets[0].state).toBe('held')
  expect(cur.ages[0]).toBe(2)
  cur = advanceDay(cur, 2)
  expect(cur.buckets[0].state).toBe('force_sell')
  expect(cur.ages[0]).toBe(3)
  // custom large threshold: no flip at the default-20 boundary
  let big: any = applyBuyFill(s, 0, 10, 1000000n, 0)
  for (let i = 0; i < 21; i++) big = advanceDay(big, 30)
  expect(big.buckets[0].state).toBe('held')
  expect(big.ages[0]).toBe(21)
  // omitted arg keeps default 20
  let def: any = applyBuyFill(s, 0, 10, 1000000n, 0)
  for (let i = 0; i < 20; i++) def = advanceDay(def)
  expect(def.buckets[0].state).toBe('held')
  def = advanceDay(def)
  expect(def.buckets[0].state).toBe('force_sell')
})
