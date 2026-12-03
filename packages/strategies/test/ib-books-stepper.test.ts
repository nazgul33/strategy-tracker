import { describe, expect, test } from 'bun:test'
import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibBooks, ibBooksStepper } from '@st/strategies/infinite-buying'
import type { IbCorrection, IbCycleParams, IbFill } from '@st/strategies/infinite-buying'

const cycle: IbCycleParams = { startDate: '2026-12-07', poolCents: 500_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0 }
const mornings = (n: number, from: ISODate = '2026-12-04'): ISODate[] => {
  const out: ISODate[] = []
  for (let d = from, i = 0; i < n; d = nextTradingDay(d), i++) out.push(d)
  return out
}
const D = mornings(14)
const fill = (id: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: ISODate, extra: Partial<IbFill> = {}): IbFill =>
  ({ id, side, shares, price, feeCents: id, filledOn, ...extra })

// ids out of order inside a day, every place, a sell-out and a buy again
const fills: IbFill[] = [
  fill(9, 'buy', 10, 400_000n, D[3]!),
  fill(2, 'buy', 3, 410_000n, D[3]!, { place: 'after-close' }),
  fill(7, 'buy', 5, 390_000n, D[3]!, { place: 'before-close' }),
  fill(4, 'sell', 4, 450_000n, D[4]!, { place: 'before-close' }),
  fill(3, 'buy', 6, 380_000n, D[4]!),
  fill(12, 'buy', 6, 375_000n, D[6]!),
  fill(11, 'sell', 2, 470_000n, D[6]!, { place: 'after-close' }),
  fill(20, 'buy', 8, 360_000n, D[8]!),
  // a large partial sell: 42 shares are held after the manual correction, the split and the earlier fills, so 16 are left
  fill(21, 'sell', 26, 500_000n, D[10]!, { place: 'before-close' }),
  fill(30, 'buy', 5, 350_000n, D[12]!),
]
// one of each kind dated on a fill day, one before the cycle, one on a morning no fill has
const corrections: IbCorrection[] = [
  { id: 5, kind: 'cash', effectiveOn: D[1]!, amountCents: 12_345 },
  { id: 8, kind: 'split', effectiveOn: D[4]!, ratioNum: 2, ratioDen: 1 },
  { id: 6, kind: 'manual', effectiveOn: D[6]!, shares: 30, avgPrice: 200_000n },
  { id: 1, kind: 'none', effectiveOn: D[8]! },
  { id: 2, kind: 'cash', effectiveOn: D[9]!, amountCents: -777 },
]

function pinned(f: readonly IbFill[], c: readonly IbCorrection[]): void {
  const step = ibBooksStepper(cycle, f, c)
  for (const m of D) expect(step(m)).toEqual(ibBooks(cycle, f, c, m))
}

describe('the books stepper answers what ibBooks answers at every morning', () => {
  test('fills of every place, ids out of order, no corrections', () => pinned(fills, []))
  test('corrections of every kind, dated on fill days and on none', () => pinned(fills, corrections))
  test('a split alone', () => pinned(fills, [corrections[1]!]))
  test('a correction and a fill on one morning: the correction counts that morning, the fill the next', () => {
    pinned([fill(1, 'buy', 10, 400_000n, D[2]!)], [{ id: 1, kind: 'manual', effectiveOn: D[2]!, shares: 4, avgPrice: 300_000n }])
  })
  test('the same morning twice and a morning before every event', () => {
    const step = ibBooksStepper(cycle, fills, corrections)
    expect(step(D[0]!)).toEqual(ibBooks(cycle, fills, corrections, D[0]!))
    expect(step(D[5]!)).toEqual(ibBooks(cycle, fills, corrections, D[5]!))
    expect(step(D[5]!)).toEqual(ibBooks(cycle, fills, corrections, D[5]!))
  })
  test('no events at all', () => pinned([], []))
  test('the input arrays are not changed', () => {
    const before = JSON.stringify([fills, corrections], (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    pinned(fills, corrections)
    expect(JSON.stringify([fills, corrections], (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(before)
  })
  test('a morning that goes back throws a RangeError', () => {
    const step = ibBooksStepper(cycle, fills, corrections)
    step(D[5]!)
    expect(() => step(D[4]!)).toThrow(RangeError)
  })
})
