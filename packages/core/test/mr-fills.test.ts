import { test, expect } from 'bun:test'
import { emptyState, applyBuyFill, applySellFill } from '../src/mr-fills'
import { DomainError } from '../src/domain'
import { roundDiv } from '../src/money'

test('buy fill', () => {
  const s = emptyState(10)
  s.cashCents = 5_000_000
  const out = applyBuyFill(s, 0, 55, 3402300n, 34)
  expect(out.buckets[0]!.state).toBe('held')
  expect(out.buckets[0]!.shares).toBe(55)
  expect(out.buckets[0]!.buyPrice).toBe(3402300n)
  const cost = Number(roundDiv(3402300n * 55n, 100n))
  expect(out.cashCents).toBe(5_000_000 - (cost + 34))
  // input not mutated
  expect(s.buckets[0]!.state).toBe('empty')
  expect(s.cashCents).toBe(5_000_000)
})

test('partial sell', () => {
  const s = emptyState(1); s.cashCents = 0
  const b = applyBuyFill(s, 0, 300, 1000000n, 0)
  const out = applySellFill(b, 0, 120, 1020000n, 21)
  expect(out.buckets[0]!.state).toBe('held')
  expect(out.buckets[0]!.shares).toBe(180)
  expect(out.buckets[0]!.buyPrice).toBe(1000000n)
  // 2026-11-14: partial sells now record a tranche row (spec 2026-11-14-partial-sell-history)
  expect(out.closed.length).toBe(1)
  expect(out.closed[0]).toEqual({
    index: 0, shares: 120, buyPrice: 1000000n, soldPrice: 1020000n,
    buyFeeCents: 0, sellFeeCents: 21, openedOn: '', closedOn: '',
  })
  const proceeds = Number(roundDiv(1020000n * 120n, 100n))
  // cash increased by proceeds - 21 relative to after buy
  expect(out.cashCents - b.cashCents).toBe(proceeds - 21)
})

test('full sell', () => {
  const s = emptyState(1); s.cashCents = 0
  const b = applyBuyFill(s, 0, 300, 1000000n, 20, '2026-01-02')
  const p = applySellFill(b, 0, 120, 1020000n, 21)
  const out = applySellFill(p, 0, 180, 1020000n, 21, '2026-02-05')
  expect(out.buckets[0]!.state).toBe('empty')
  expect(out.buckets[0]!.shares).toBe(0)
  expect(out.buckets[0]!.buyPrice).toBe(0n)
  // 2026-11-14: the partial tranche now precedes the closing row (spec 2026-11-14-partial-sell-history)
  expect(out.closed.length).toBe(2)
  const cb = out.closed[1]!
  expect(cb.openedOn).toBe('2026-01-02')
  expect(cb.closedOn).toBe('2026-02-05')
  expect(cb.buyFeeCents).toBe(12) // 20 - round(20 * 120 / 300)
  expect(cb.sellFeeCents).toBe(21)
  const realized = Number(roundDiv((cb.soldPrice - cb.buyPrice) * BigInt(cb.shares), 100n)) - cb.buyFeeCents - cb.sellFeeCents
  expect(realized).toBe(35967)
})

test('throws', () => {
  const s = emptyState(1)
  const b = applyBuyFill(s, 0, 10, 1000000n, 0)
  expect(() => applySellFill(b, 0, 11, 1000000n, 0)).toThrow(DomainError)
  expect(() => applySellFill(emptyState(1), 0, 1, 1000000n, 0)).toThrow(DomainError)
  expect(() => applyBuyFill(b, 0, 1, 1000000n, 0)).toThrow(DomainError)
})

test('error kinds', () => {
  const s = emptyState(1)
  const b = applyBuyFill(s, 0, 10, 1000000n, 0)
  // invalid shares on buy
  for (const bad of [0, -1, 1.5, NaN]) {
    expect(() => applyBuyFill(s, 0, bad, 1000000n, 0)).toThrow(DomainError)
    try { applyBuyFill(s, 0, bad, 1000000n, 0) } catch (e) {
      expect((e as DomainError).kind).toBe('invalid-shares')
    }
  }
  // invalid shares on sell (NaN would otherwise slip past shares > held check)
  for (const bad of [0, -1, 1.5, NaN]) {
    expect(() => applySellFill(b, 0, bad, 1000000n, 0)).toThrow(DomainError)
    try { applySellFill(b, 0, bad, 1000000n, 0) } catch (e) {
      expect((e as DomainError).kind).toBe('invalid-shares')
    }
  }
  // out-of-range bucket index
  try { applyBuyFill(s, 10, 1, 1000000n, 0) } catch (e) {
    expect((e as DomainError).kind).toBe('bucket-not-found')
  }
  try { applySellFill(b, -1, 1, 1000000n, 0) } catch (e) {
    expect((e as DomainError).kind).toBe('bucket-not-found')
  }
})

test('cents rounding via roundDiv (buy cost and sell proceeds)', () => {
  // buy: 3402301 * 3 = 10206903 / 100 = 102069.03 -> rounds DOWN to 102069
  const s = emptyState(1); s.cashCents = 500_000
  const out = applyBuyFill(s, 0, 3, 3402301n, 0)
  expect(out.cashCents).toBe(500_000 - 102_069)
  // sell: 1000050 * 3 = 3000150 / 100 = 30001.5 -> half-up to 30002
  const sold = applySellFill(out, 0, 3, 1000050n, 0)
  expect(sold.cashCents - out.cashCents).toBe(30_002)
})

test('partial sell appends a tranche row', () => {
  const s = emptyState(1); s.cashCents = 0
  const b = applyBuyFill(s, 0, 300, 1000000n, 7, '2026-01-02')
  const out = applySellFill(b, 0, 120, 1020000n, 21, '2026-01-09')
  expect(out.closed.length).toBe(1)
  expect(out.closed[0]).toEqual({
    index: 0, shares: 120, buyPrice: 1000000n, soldPrice: 1020000n,
    buyFeeCents: 3, sellFeeCents: 21, openedOn: '2026-01-02', closedOn: '2026-01-09',
  })
  expect(out.buckets[0]!.state).toBe('held')
  expect(out.buckets[0]!.shares).toBe(180)
  expect(out.buckets[0]!.buyPrice).toBe(1000000n)
  expect(out.buckets[0]!.buyFeeCents).toBe(4) // 7 - round(7 * 120 / 300)
})

test('buy fees sum exactly across partial and closing rows', () => {
  const s = emptyState(1); s.cashCents = 0
  const b = applyBuyFill(s, 0, 300, 1000000n, 7, '2026-01-02')
  const p = applySellFill(b, 0, 120, 1020000n, 21, '2026-01-09')
  const out = applySellFill(p, 0, 180, 990000n, 25, '2026-02-01')
  expect(out.closed.length).toBe(2)
  expect(out.closed.reduce((n, c) => n + c.buyFeeCents, 0)).toBe(7)
  expect(out.closed.reduce((n, c) => n + c.sellFeeCents, 0)).toBe(46)
  expect(out.buckets[0]!.state).toBe('empty')
})

test('over-sell guard survives partial rows', () => {
  const s = emptyState(1); s.cashCents = 0
  const b = applyBuyFill(s, 0, 300, 1000000n, 0)
  const p = applySellFill(b, 0, 250, 1020000n, 0)
  expect(() => applySellFill(p, 0, 51, 1020000n, 0)).toThrow() // DomainError too-many-shares
})
