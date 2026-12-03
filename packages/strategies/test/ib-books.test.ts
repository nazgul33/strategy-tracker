import { describe, test, expect } from 'bun:test'
import { ibBookIssue, ibBooks } from '@st/strategies/infinite-buying'
import type { IbCorrection, IbCycleParams, IbFill } from '@st/strategies/infinite-buying'

const cycle: IbCycleParams = { startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0 }
const buy = (id: number, shares: number, price: bigint, filledOn: string, feeCents = 0): IbFill => ({ id, side: 'buy', shares, price, feeCents, filledOn })
const sell = (id: number, shares: number, price: bigint, filledOn: string, feeCents = 0): IbFill => ({ id, side: 'sell', shares, price, feeCents, filledOn })

describe('ib books', () => {
  test('a buy sets shares, average, cash and fees', () => {
    const b = ibBooks(cycle, [buy(1, 9, 110_000n, '2026-12-07', 7)], [])
    expect(b).toMatchObject({ shares: 9, avg: 110_000n, cashCents: 190_093, feesCents: 7, buys: 1, sells: 0 })
  })
  test('a second buy averages, a sell leaves the average and books realized net of fees', () => {
    const fills = [buy(1, 9, 110_000n, '2026-12-07', 7), buy(2, 3, 120_000n, '2026-12-07'), sell(3, 4, 130_000n, '2026-12-08')]
    const two = ibBooks(cycle, fills.slice(0, 2), [])
    expect(two.avg).toBe(112_500n)
    const b = ibBooks(cycle, fills, [])
    expect(b.avg).toBe(112_500n)
    expect(b.shares).toBe(8)
    expect(b.cashCents).toBe(two.cashCents + 5_200)
    expect(b.realizedCents).toBe(693)
    expect(b.sells).toBe(1)
  })
  test('selling everything clears the average; a later buy takes the new price', () => {
    const fills = [buy(1, 9, 110_000n, '2026-12-07'), sell(2, 9, 120_000n, '2026-12-08')]
    expect(ibBooks(cycle, fills, [])).toMatchObject({ shares: 0, avg: 0n })
    expect(ibBooks(cycle, [...fills, buy(3, 3, 115_000n, '2026-12-09')], []).avg).toBe(115_000n)
  })
  test('the morning cut: fills dated before it, corrections dated on or before it', () => {
    const fills = [buy(1, 9, 110_000n, '2026-12-08')]
    const cash: IbCorrection[] = [{ id: 1, kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1_000 }]
    expect(ibBooks(cycle, fills, [], '2026-12-08').shares).toBe(0)
    expect(ibBooks(cycle, fills, [], '2026-12-09').shares).toBe(9)
    expect(ibBooks(cycle, [], cash, '2026-12-08').cashCents).toBe(201_000)
    expect(ibBooks(cycle, [], cash, '2026-12-07').cashCents).toBe(200_000)
  })
  test('a correction applies before the fills of its day', () => {
    const corr: IbCorrection[] = [{ id: 9, kind: 'split', effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1 }]
    const b = ibBooks(cycle, [buy(1, 100, 100_000n, '2026-12-07'), buy(2, 10, 50_000n, '2026-12-09')], corr)
    expect(b.shares).toBe(210)
    expect(b.avg).toBe(50_000n)
  })
  test('split, merge, manual and none corrections', () => {
    const base = [buy(1, 100, 100_000n, '2026-12-07')]
    const at = (c: IbCorrection) => ibBooks(cycle, base, [c])
    expect(at({ id: 1, kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 })).toMatchObject({ shares: 200, avg: 50_000n })
    expect(ibBooks(cycle, [buy(1, 10, 100_000n, '2026-12-07')], [{ id: 1, kind: 'split', effectiveOn: '2026-12-08', ratioNum: 1, ratioDen: 4 }])).toMatchObject({ shares: 2, avg: 400_000n })
    expect(at({ id: 1, kind: 'manual', effectiveOn: '2026-12-08', shares: 7, avgPrice: 123_400n })).toMatchObject({ shares: 7, avg: 123_400n })
    expect(at({ id: 1, kind: 'none', effectiveOn: '2026-12-08' })).toEqual(ibBooks(cycle, base, []))
  })
  test('book issues', () => {
    expect(ibBookIssue(cycle, [sell(1, 10, 100_000n, '2026-12-07'), buy(2, 10, 100_000n, '2026-12-08')], [])).toBe('negative-shares')
    expect(ibBookIssue(cycle, [buy(1, 100, 300_000n, '2026-12-07')], [])).toBe('negative-cash')
    expect(ibBookIssue(cycle, [buy(1, 10, 100_000n, '2026-12-07'), sell(2, 10, 110_000n, '2026-12-08')], [])).toBeNull()
  })
  test('a sell and a buy on one day are judged together', () => {
    expect(ibBookIssue(cycle, [buy(1, 5, 100_000n, '2026-12-08'), sell(2, 10, 100_000n, '2026-12-08'), buy(3, 5, 100_000n, '2026-12-08')], [])).toBeNull()
  })
})
