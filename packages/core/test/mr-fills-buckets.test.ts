import { test, expect, describe } from 'bun:test'
import { emptyState, applyBuyFill, applySellFill, nextBuyBucketIndex, addBuyFill, isMergeableBucket, sameDayBuyBucketIndex, tradeValueCents, buyCostCents } from '../src/mr-fills'
import { DomainError } from '../src/domain'
import { roundDiv } from '../src/money'

describe('nextBuyBucketIndex', () => {
  test('fresh state and progressively filled buckets', () => {
    const s0 = emptyState(3)
    expect(nextBuyBucketIndex(s0)).toBe(0)
    const s1 = applyBuyFill(s0, 0, 10, 1000000n, 0)
    expect(nextBuyBucketIndex(s1)).toBe(1)
    const s2 = applyBuyFill(s1, 1, 10, 1000000n, 0)
    expect(nextBuyBucketIndex(s2)).toBe(2)
    const s3 = applyBuyFill(s2, 2, 10, 1000000n, 0)
    expect(nextBuyBucketIndex(s3)).toBeNull()
  })

  test('skips a closed bucket', () => {
    let s = emptyState(3)
    s = applyBuyFill(s, 0, 10, 1000000n, 0)
    s = applySellFill(s, 0, 10, 1000000n, 0, '2026-01-05')
    // bucket 0 is empty again but closed
    expect(s.buckets[0]!.state).toBe('empty')
    expect(s.closed.some((c) => c.index === 0)).toBe(true)
    expect(nextBuyBucketIndex(s)).toBe(1)
  })

  test('closed bucket in the middle', () => {
    let s = emptyState(3)
    s = applyBuyFill(s, 1, 10, 1000000n, 0)
    s = applySellFill(s, 1, 10, 1000000n, 0, '2026-01-05')
    // buckets 0 and 2 are empty and never used
    expect(nextBuyBucketIndex(s)).toBe(0)
    s = applyBuyFill(s, 0, 10, 1000000n, 0)
    expect(nextBuyBucketIndex(s)).toBe(2)
  })

  test('all closed falls back to the lowest closed index', () => {
    let s = emptyState(2)
    s = applyBuyFill(s, 0, 10, 1000000n, 0)
    s = applySellFill(s, 0, 10, 1000000n, 0, '2026-01-05')
    s = applyBuyFill(s, 1, 10, 1000000n, 0)
    s = applySellFill(s, 1, 10, 1000000n, 0, '2026-01-06')
    expect(s.closed.length).toBe(2)
    expect(nextBuyBucketIndex(s)).toBe(0)
  })

  test('held buckets are ignored even when a closed one is free', () => {
    let s = emptyState(2)
    s = applyBuyFill(s, 0, 10, 1000000n, 0)
    s = applySellFill(s, 0, 10, 1000000n, 0, '2026-01-05')
    s = applyBuyFill(s, 1, 10, 1000000n, 0)
    // bucket 0 is empty but closed; bucket 1 is held. No never-used bucket
    // remains, so the fallback takes the free closed bucket 0; the held
    // bucket 1 does not block the pick. (The plan text said null here, but
    // null is only for an all-held state with no empty bucket at all — see
    // docs/superpowers/specs/2026-11-14-buy-next-bucket-design.md.)
    expect(s.buckets[1]!.state).toBe('held')
    expect(nextBuyBucketIndex(s)).toBe(0)
  })
})

function tranche(index: number, openedOn: string, closedOn: string) {
  return { index, shares: 1, buyPrice: 100n, soldPrice: 110n, buyFeeCents: 0, sellFeeCents: 0, openedOn, closedOn }
}

describe('addBuyFill', () => {
  const D = '2026-11-24'
  function held() {
    const s = emptyState(10)
    s.cashCents = 5_000_000
    return applyBuyFill(s, 5, 26, 378500n, 69, D)
  }

  test('merges the 2026-11-24 rungs into one bucket at the weighted average', () => {
    const a = addBuyFill(held(), 5, 26, 371000n, 68)
    const b = addBuyFill(a, 5, 94, 319896n, 210)
    const bk = b.buckets[5]!
    expect(bk.shares).toBe(146)
    expect(bk.buyPrice).toBe(339433n)
    expect(bk.buyFeeCents).toBe(347)
    expect(bk.filledOn).toBe(D)
    expect(bk.state).toBe('held')
    const c = (p: bigint, n: bigint) => Number(roundDiv(p * n, 100n))
    expect(b.cashCents).toBe(
      5_000_000 - (c(378500n, 26n) + 69) - (c(371000n, 26n) + 68) - (c(319896n, 94n) + 210),
    )
  })

  test('refuses an empty bucket with bucket-not-held', () => {
    expect(() => addBuyFill(emptyState(3), 1, 5, 100n, 0)).toThrow(new DomainError('bucket-not-held'))
  })

  test('refuses an unknown bucket and bad shares', () => {
    expect(() => addBuyFill(held(), 99, 5, 100n, 0)).toThrow(new DomainError('bucket-not-found'))
    expect(() => addBuyFill(held(), 5, 0, 100n, 0)).toThrow(new DomainError('invalid-shares'))
  })

  test('keeps the age', () => {
    const s = held()
    s.ages[5] = 3
    expect(addBuyFill(s, 5, 2, 100n, 0).ages[5]).toBe(3)
  })

  test('refuses a force_sell bucket with bucket-not-mergeable', () => {
    const s = held()
    s.buckets[5]!.state = 'force_sell'
    expect(() => addBuyFill(s, 5, 2, 100n, 0)).toThrow(new DomainError('bucket-not-mergeable'))
  })

  test('checkMergeable: false merges into a partly sold bucket but still refuses empty and unknown ones', () => {
    const s = applyBuyFill(emptyState(2), 0, 10, 1000000n, 0, D)
    const p = applySellFill(s, 0, 4, 1100000n, 0, D)
    const out = addBuyFill(p, 0, 6, 800000n, 0, { checkMergeable: false })
    expect(out.buckets[0]).toMatchObject({ shares: 12, state: 'held' })
    expect(() => addBuyFill(p, 1, 6, 800000n, 0, { checkMergeable: false })).toThrow(new DomainError('bucket-not-held'))
    expect(() => addBuyFill(p, 9, 6, 800000n, 0, { checkMergeable: false })).toThrow(new DomainError('bucket-not-found'))
    expect(() => addBuyFill(p, 0, 0, 800000n, 0, { checkMergeable: false })).toThrow(new DomainError('invalid-shares'))
  })

  test('refuses a partly sold bucket with bucket-not-mergeable', () => {
    const s = applyBuyFill(emptyState(2), 0, 10, 1000000n, 0, D)
    const p = applySellFill(s, 0, 4, 1100000n, 0, D)
    expect(() => addBuyFill(p, 0, 6, 800000n, 0)).toThrow(new DomainError('bucket-not-mergeable'))
  })
})

describe('nextBuyBucketIndex with buyOn', () => {
  const D = '2026-11-24'
  test('skips buckets closed on the buy day', () => {
    const s = emptyState(3)
    s.closed = [tranche(0, 'a', D), tranche(1, 'a', '2026-11-20'), tranche(2, 'a', D)]
    expect(nextBuyBucketIndex(s)).toBe(0)
    expect(nextBuyBucketIndex(s, D)).toBe(1)
    s.closed.push(tranche(1, 'b', D))
    expect(nextBuyBucketIndex(s, D)).toBeNull()
  })
  test('still prefers a never-used bucket', () => {
    const s = emptyState(4)
    s.closed = [tranche(0, 'a', D), tranche(1, 'a', '2026-11-20'), tranche(2, 'a', D)]
    expect(nextBuyBucketIndex(s, D)).toBe(3)
  })
})

describe('isMergeableBucket', () => {
  const D = '2026-11-24'
  test('held is mergeable; empty, force_sell, partly sold are not', () => {
    const s = applyBuyFill(emptyState(4), 0, 10, 1000000n, 0, D)
    expect(isMergeableBucket(s, 0)).toBe(true)
    expect(isMergeableBucket(s, 1)).toBe(false)
    const f = applyBuyFill(emptyState(1), 0, 10, 1000000n, 0, D)
    f.buckets[0]!.state = 'force_sell'
    expect(isMergeableBucket(f, 0)).toBe(false)
    expect(isMergeableBucket(applySellFill(s, 0, 4, 1100000n, 0, D), 0)).toBe(false)
  })
  test('an older closed tranche on the index does not block a later re-buy', () => {
    const s = applyBuyFill(emptyState(1), 0, 10, 1000000n, 0, D)
    s.closed = [tranche(0, '2026-11-01', '2026-11-10')]
    expect(isMergeableBucket(s, 0)).toBe(true)
  })
})

describe('sameDayBuyBucketIndex', () => {
  test('lowest mergeable bucket held on that day', () => {
    let s = emptyState(8)
    s = applyBuyFill(s, 5, 10, 1000000n, 0, '2026-11-24')
    s = applyBuyFill(s, 3, 10, 1000000n, 0, '2026-11-24')
    s = applyBuyFill(s, 1, 10, 1000000n, 0, '2026-11-20')
    expect(sameDayBuyBucketIndex(s, '2026-11-24')).toBe(3)
    expect(sameDayBuyBucketIndex(s, '2026-11-20')).toBe(1)
    expect(sameDayBuyBucketIndex(s, '2026-11-25')).toBeNull()
    const p = applySellFill(s, 3, 4, 1100000n, 0, '2026-11-24')
    expect(sameDayBuyBucketIndex(p, '2026-11-24')).toBe(5)
  })
})

describe('tradeValueCents', () => {
  test('rounds shares at a four-decimal price to whole cents, half up', () => {
    expect(tradeValueCents(123456n, 7)).toBe(8642) // 7 x 12.3456 = 86.4192 -> 86.42
    expect(tradeValueCents(100050n, 1)).toBe(1001) // 10.005 -> 10.01
    expect(tradeValueCents(100049n, 1)).toBe(1000)
  })

  test('is the rule of a buy cost', () => {
    expect(buyCostCents(123456n, 7)).toBe(tradeValueCents(123456n, 7))
  })
})
