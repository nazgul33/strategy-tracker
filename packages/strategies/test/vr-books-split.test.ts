import { describe, expect, test } from 'bun:test'
import { vrBooks } from '@st/strategies/value-rebalancing'
import type { VrCashMove, VrFill, VrSplit } from '@st/strategies/value-rebalancing'

const moves: VrCashMove[] = [{ kind: 'open', amountCents: 1_000_000, movedOn: '2026-11-01' }]
const buy = (shares: number, price: bigint, filledOn: string): VrFill => ({ side: 'buy', shares, price, feeCents: 0, filledOn })
const sell = (shares: number, price: bigint, filledOn: string): VrFill => ({ side: 'sell', shares, price, feeCents: 0, filledOn })
const four: VrSplit = { effectiveOn: '2026-12-08', sharesAfter: 400, cashInLieuCents: 0 }

describe('vrBooks through a split', () => {
  test('no splits: unchanged', () => {
    const fills = [buy(100, 400_000n, '2026-11-02'), sell(10, 450_000n, '2026-11-20')]
    expect(vrBooks(fills, moves, [])).toEqual(vrBooks(fills, moves))
    expect(vrBooks(fills, moves).shares).toBe(90)
  })

  test('100 shares, a 4-for-1 answer, then a sell of 40 after it: 360', () => {
    const fills = [buy(100, 400_000n, '2026-11-02'), sell(40, 110_000n, '2026-12-09')]
    const b = vrBooks(fills, moves, [four])
    expect(b.shares).toBe(360)
    expect(b.buyCostCents).toBe(400_000)
    expect(b.sellProceedsCents).toBe(44_000)
    expect(b.poolCents).toBe(1_000_000 - 400_000 + 44_000)
  })

  test('a fill on the split day counts after it; one before counts only through the answer', () => {
    const b = vrBooks([buy(100, 400_000n, '2026-12-07'), buy(5, 100_000n, '2026-12-08')], moves, [four])
    expect(b.shares).toBe(405)
  })

  test('cash in lieu adds to the Pool; costs and proceeds are untouched', () => {
    const fills = [buy(45, 600_000n, '2026-11-02')]
    const plain = vrBooks(fills, moves)
    const b = vrBooks(fills, moves, [{ effectiveOn: '2026-12-08', sharesAfter: 4, cashInLieuCents: 1_240 }])
    expect(b.shares).toBe(4)
    expect(b.poolCents).toBe(plain.poolCents + 1_240)
    expect(b.buyCostCents).toBe(plain.buyCostCents)
    expect(b.netInvestedCents).toBe(plain.netInvestedCents)
  })

  test('the latest split wins, whatever the order given; every cash in lieu counts', () => {
    const first: VrSplit = { effectiveOn: '2026-12-08', sharesAfter: 400, cashInLieuCents: 5 }
    const second: VrSplit = { effectiveOn: '2026-12-20', sharesAfter: 40, cashInLieuCents: 7 }
    const fills = [buy(100, 400_000n, '2026-11-02'), sell(40, 110_000n, '2026-12-09'), buy(2, 100_000n, '2026-12-21')]
    for (const splits of [[first, second], [second, first]]) {
      const b = vrBooks(fills, moves, splits)
      expect(b.shares).toBe(42)
      expect(b.poolCents).toBe(vrBooks(fills, moves).poolCents + 12)
    }
  })
})
