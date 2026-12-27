import { describe, expect, test } from 'bun:test'
import { applyBuyFill, applySellFill, DomainError, emptyState, type Bucket, type ISODate, type RunState } from '@st/core'
import { applyMrSplit, heldShares } from '../src/domain/mr/split'
import { rebuildState } from '../src/domain/mr/recompute'
import type { FillRow } from '../src/domain/repo-types'
import type { RunSplitAnswerRow } from '../src/domain/run-split-types'

const held = (index: number, shares: number, buyPrice: bigint, filledOn: ISODate, o: Partial<Bucket> = {}): Bucket =>
  ({ index, state: 'held', shares, buyPrice, buyFeeCents: 0, filledOn, ...o })
const stateOf = (buckets: Bucket[], o: Partial<RunState> = {}): RunState => {
  const s = emptyState(10)
  for (const b of buckets) { s.buckets[b.index] = b; s.ages[b.index] = 3 }
  return { ...s, cashCents: 100_000, ...o }
}
const answer = (effectiveOn: ISODate, o: Partial<RunSplitAnswerRow> = {}): RunSplitAnswerRow => ({
  id: 1, runId: 1, ticker: 'SPY', effectiveOn, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 4, cashInLieuCents: 2500,
  sharesBefore: 45, stateBefore: null, createdAt: '2026-12-10 00:00:00', createdAtMs: 0, ...o,
})
const buyFill = (id: number, bucketIdx: number, shares: number, price: bigint, filledOn: ISODate): FillRow =>
  ({ id, runId: 1, bucketIdx, side: 'buy', ticker: 'SPY', shares, price, fee: 0, filledOn, source: 'manual' })
const sellFill = (id: number, bucketIdx: number, shares: number, price: bigint, filledOn: ISODate): FillRow => ({ ...buyFill(id, bucketIdx, shares, price, filledOn), side: 'sell' })

describe('applyMrSplit', () => {
  const three = () => stateOf([held(0, 15, 1_000_000n, '2026-11-02'), held(1, 15, 1_000_000n, '2026-11-03'), held(2, 15, 1_000_000n, '2026-11-04')])
  const apply = (s: RunState, o: Partial<Parameters<typeof applyMrSplit>[1]> = {}) =>
    applyMrSplit(s, { effectiveOn: '2026-12-10', sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 2500, ...o })

  test('three buckets of 15 in a 1-for-10: 2, 1, 1, the oldest takes the tie, cost and cash as told', () => {
    const before = three()
    const next = apply(before)
    expect(next.buckets.slice(0, 3).map((b) => b.shares)).toEqual([2, 1, 1])
    expect(next.buckets.slice(0, 3).map((b) => b.buyPrice)).toEqual([7_500_000n, 15_000_000n, 15_000_000n])
    expect(next.cashCents).toBe(102_500)
    expect(next.buckets.slice(0, 3).map((b) => [b.state, b.filledOn, b.buyFeeCents])).toEqual([['held', '2026-11-02', 0], ['held', '2026-11-03', 0], ['held', '2026-11-04', 0]])
    expect(next.ages).toEqual(before.ages)
    expect(heldShares(next)).toBe(4)
    expect(heldShares(before)).toBe(45)
  })

  test('the tie goes to the oldest filledOn, then the lower index, whatever the index order', () => {
    const s = stateOf([held(0, 15, 1_000_000n, '2026-11-04'), held(1, 15, 1_000_000n, '2026-11-02'), held(2, 15, 1_000_000n, '2026-11-02')])
    expect(apply(s).buckets.slice(0, 3).map((b) => b.shares)).toEqual([1, 2, 1])
  })

  test('the largest remainder takes the extra share before the oldest bucket does', () => {
    const s = stateOf([held(0, 5, 1_000_000n, '2026-11-02'), held(1, 3, 1_000_000n, '2026-11-03')])
    const next = applyMrSplit(s, { effectiveOn: '2026-12-10', sharesBefore: 8, sharesAfter: 2, cashInLieuCents: 0 })
    expect(next.buckets.slice(0, 2).map((b) => b.shares)).toEqual([1, 1])
  })

  test('a 4-for-1 split of 10 and 15 shares gives 40 and 60, the prices a quarter', () => {
    const s = stateOf([held(0, 10, 4_000_000n, '2026-11-02'), held(1, 15, 2_000_000n, '2026-11-03')])
    const next = applyMrSplit(s, { effectiveOn: '2026-12-10', sharesBefore: 25, sharesAfter: 100, cashInLieuCents: 0 })
    expect(next.buckets.slice(0, 2).map((b) => [b.shares, b.buyPrice])).toEqual([[40, 1_000_000n], [60, 500_000n]])
    expect(next.cashCents).toBe(100_000)
  })

  test('force_sell and the buy fee are kept, an empty bucket and the closed list are left alone', () => {
    const s = stateOf([held(0, 20, 1_000_000n, '2026-10-01', { state: 'force_sell', buyFeeCents: 7 }), held(3, 20, 1_000_000n, '2026-11-02')])
    s.ages[0] = 25
    s.closed = [{ index: 5, shares: 1, buyPrice: 1n, soldPrice: 2n, buyFeeCents: 0, sellFeeCents: 0, openedOn: '2026-01-01', closedOn: '2026-01-02' }]
    const next = applyMrSplit(s, { effectiveOn: '2026-12-10', sharesBefore: 40, sharesAfter: 40, cashInLieuCents: 0 })
    expect(next.buckets[0]).toMatchObject({ state: 'force_sell', shares: 20, buyFeeCents: 7, filledOn: '2026-10-01' })
    expect(next.ages[0]).toBe(25)
    expect(next.buckets[1]).toEqual(s.buckets[1]!)
    expect(next.closed).toEqual(s.closed)
  })

  test('a bucket left with no whole share is closed on the split day as a tranche sold at 0 (C5)', () => {
    const s = stateOf([held(0, 4, 2_000_000n, '2026-11-02', { buyFeeCents: 3 }), held(1, 4, 2_000_000n, '2026-11-03'), held(2, 4, 2_000_000n, '2026-11-04', { buyFeeCents: 5 })])
    const next = applyMrSplit(s, { effectiveOn: '2026-12-10', sharesBefore: 12, sharesAfter: 2, cashInLieuCents: 1200 })
    expect(next.buckets.slice(0, 3).map((b) => b.shares)).toEqual([1, 1, 0])
    expect(next.buckets[2]).toEqual({ index: 2, state: 'empty', shares: 0, buyPrice: 0n, buyFeeCents: 0, filledOn: '' })
    expect(next.closed).toEqual([{ index: 2, shares: 4, buyPrice: 2_000_000n, soldPrice: 0n, buyFeeCents: 5, sellFeeCents: 0, openedOn: '2026-11-04', closedOn: '2026-12-10' }])
    expect(2 in next.ages).toBe(false)
    expect(next.ages[0]).toBe(3)
    expect(next.cashCents).toBe(101_200)
  })

  test('held shares other than the answer’s balance are split-stale', () => {
    expect(() => apply(three(), { sharesBefore: 44 })).toThrow(DomainError)
    try { apply(three(), { sharesBefore: 44 }) } catch (e) { expect((e as DomainError).kind).toBe('split-stale') }
  })
})

describe('rebuildState through answers', () => {
  const TODAY = '2026-12-12'
  const pre = [buyFill(1, 0, 10, 1_000_000n, '2026-11-02'), buyFill(2, 1, 15, 1_000_000n, '2026-11-03')]
  const post = [buyFill(3, 2, 2, 5_000_000n, '2026-12-11'), sellFill(4, 0, 1, 12_000_000n, '2026-12-12')]
  const split = answer('2026-12-10', { sharesBefore: 25, sharesAfter: 5, cashInLieuCents: 500, numerator: 1, denominator: 5 })

  test('fills before and after an answer replay to the state of applyMrSplit on the pre-split state, then the post-split fills', () => {
    const viaAnswer = rebuildState([...pre, ...post], 1_000_000, TODAY, 10, [split])
    const atSplit = applyMrSplit(rebuildState(pre, 1_000_000, TODAY, 10), { effectiveOn: '2026-12-10', sharesBefore: 25, sharesAfter: 5, cashInLieuCents: 500 })
    expect(atSplit.buckets.slice(0, 2).map((b) => b.shares)).toEqual([2, 3])
    expect(atSplit.cashCents).toBe(750_500)
    const expected = applySellFill(applyBuyFill(atSplit, 2, 2, 5_000_000n, 0, '2026-12-11'), 0, 1, 12_000_000n, 0, '2026-12-12')
    expect(viaAnswer.buckets).toEqual(expected.buckets)
    expect(viaAnswer.closed).toEqual(expected.closed)
    expect(viaAnswer.cashCents).toBe(770_500)
  })

  test('a fill dated on the split day replays after the split', () => {
    const state = rebuildState([...pre, buyFill(3, 2, 2, 5_000_000n, '2026-12-10')], 1_000_000, TODAY, 10, [split])
    expect(state.buckets.slice(0, 3).map((b) => b.shares)).toEqual([2, 3, 2])
  })

  test('the answer applies at its day whatever the ids: a post-split fill booked before a pre-split one still replays after it', () => {
    const late = [buyFill(1, 2, 2, 5_000_000n, '2026-12-11'), buyFill(2, 0, 10, 1_000_000n, '2026-11-02'), buyFill(3, 1, 15, 1_000_000n, '2026-11-03')]
    const state = rebuildState(late, 1_000_000, TODAY, 10, [split])
    expect(state.buckets.slice(0, 3).map((b) => b.shares)).toEqual([2, 3, 2])
  })

  test('a none answer, and an auto answer with no shares, change nothing', () => {
    const plain = rebuildState([...pre, ...post], 1_000_000, TODAY, 10)
    expect(rebuildState([...pre, ...post], 1_000_000, TODAY, 10, [answer('2026-12-10', { kind: 'none', sharesAfter: null })])).toEqual(plain)
    expect(rebuildState([...pre, ...post], 1_000_000, TODAY, 10, [answer('2026-12-10', { kind: 'auto', sharesAfter: 0, sharesBefore: 0, cashInLieuCents: 0 })])).toEqual(plain)
  })

  test('a confirmed answer that left no whole share applies: the tranche closes at 0 and the cash in lieu is added', () => {
    const none = answer('2026-12-10', { sharesBefore: 5, sharesAfter: 0, cashInLieuCents: 5000 })
    const state = rebuildState([buyFill(1, 0, 5, 1_000_000n, '2026-11-02')], 1_000_000, TODAY, 10, [none])
    expect(heldShares(state)).toBe(0)
    expect(state.cashCents).toBe(1_000_000 - 50_000 + 5000)
    expect(state.closed).toEqual([{ index: 0, shares: 5, buyPrice: 1_000_000n, soldPrice: 0n, buyFeeCents: 0, sellFeeCents: 0, openedOn: '2026-11-02', closedOn: '2026-12-10' }])
  })

  test('two answers apply in day order', () => {
    const first = answer('2026-12-04', { sharesBefore: 25, sharesAfter: 50, cashInLieuCents: 0, id: 2 })
    const second = answer('2026-12-10', { sharesBefore: 50, sharesAfter: 10, cashInLieuCents: 0 })
    const state = rebuildState(pre, 1_000_000, TODAY, 10, [second, first])
    expect(heldShares(state)).toBe(10)
  })
})
