import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/core'
import { formatT, ibBooks, ibBudgetCents, ibReplay } from '@st/strategies/infinite-buying'
import type { IbCorrection, IbCycleParams, IbFill } from '@st/strategies/infinite-buying'

const D1 = '2026-12-07'
const D2 = '2026-12-08'
const D3 = '2026-12-09'
const cycle: IbCycleParams = { startDate: D1, poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0 }
const buy = (id: number, shares: number, price: bigint, filledOn: ISODate): IbFill =>
  ({ id, side: 'buy', shares, price, feeCents: 0, filledOn })
const manual = (id: number, effectiveOn: ISODate, shares: number, avgPrice: bigint, cashCents?: number): IbCorrection =>
  ({ id, kind: 'manual', effectiveOn, shares, avgPrice, ...(cashCents === undefined ? {} : { cashCents }) })

describe('a manual correction with cash', () => {
  test('adds the cash and keeps T; the next budget is cash / (N − T)', () => {
    const fills = [buy(1, 100, 100_000n, D1)]
    const before = ibBooks(cycle, fills, [], D2)
    expect(before.cashCents).toBe(100_000)
    expect(formatT(before.t)).toBe('10.000')
    const b = ibBooks(cycle, fills, [manual(1, D2, 99, 100_000n, 1_000)], D3)
    expect(b.shares).toBe(99)
    expect(b.cashCents).toBe(101_000)
    expect(formatT(b.t)).toBe('10.000')
    expect(ibBudgetCents(101_000, b.t, 20)).toBe(10_100)
  })

  test('realized gains the cash less the cost basis removed, whatever average is typed', () => {
    const b = ibBooks(cycle, [buy(1, 100, 100_000n, D1)], [manual(1, D2, 99, 90_000n, 1_000)], D3)
    expect(b.shares).toBe(99)
    expect(b.avg).toBe(90_000n)
    expect(b.realizedCents).toBe(-9_900)
  })

  test('to 0 shares counts a sale and the replay ends the cycle on the own morning of the correction', () => {
    const fills = [buy(1, 1, 100_000n, D1)]
    const b = ibBooks(cycle, fills, [manual(1, D2, 0, 0n, 502)], D3)
    expect(b.shares).toBe(0)
    expect(b.sells).toBe(1)
    expect(b.cashCents).toBe(199_000 + 502)
    const r = ibReplay({
      cycle, fills, corrections: [manual(1, D2, 0, 0n, 502)], holds: [], priceSplits: [],
      closes: [{ date: D1, close: 100_000n }, { date: D2, close: 100_000n }], target: D3,
    })
    expect(r).toMatchObject({ kind: 'cycle-ended', date: D2 })
  })

  test('T keeps its value to the billionth: a T of 2/3 comes back as 0.666666667, rounded half up', () => {
    const odd: IbCycleParams = { ...cycle, poolCents: 300_000 }
    const fills = [buy(1, 10, 100_000n, D1)]
    const before = ibBooks(odd, fills, [], D2).t
    expect(before.num * 3n).toBe(before.den * 2n)
    const after = ibBooks(odd, fills, [manual(1, D2, 10, 100_000n, 1_000)], D3)
    expect(after.cashCents).toBe(291_000)
    expect(after.t.num * 1_000_000_000n).toBe(666_666_667n * after.t.den)
  })

  test('without cash reads as before: shares and average set, cash, T, realized and sells unchanged', () => {
    const fills = [buy(1, 100, 100_000n, D1)]
    const b = ibBooks(cycle, fills, [manual(1, D2, 99, 90_000n)], D3)
    expect(b.shares).toBe(99)
    expect(b.avg).toBe(90_000n)
    expect(b.cashCents).toBe(100_000)
    expect(formatT(b.t)).toBe('10.000')
    expect(b.realizedCents).toBe(0)
    expect(b.sells).toBe(0)
  })
})
