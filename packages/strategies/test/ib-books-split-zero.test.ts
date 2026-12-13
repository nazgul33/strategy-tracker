import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/core'
import { IB_ENGINE_VERSION, ibBooks, ibReplay } from '@st/strategies/infinite-buying'
import type { IbCorrection, IbCycleParams, IbFill } from '@st/strategies/infinite-buying'

const D1 = '2026-12-07'
const D2 = '2026-12-08'
const D3 = '2026-12-09'
const cycle: IbCycleParams = { startDate: D1, poolCents: 200_000, surplusCents: 0, splits: 40, volatilityPpm: 150_000, costPpm: 0 }
const fill = (id: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: ISODate): IbFill =>
  ({ id, side, shares, price, feeCents: 0, filledOn })
const split = (id: number, effectiveOn: ISODate, ratioNum: number, ratioDen: number): IbCorrection =>
  ({ id, kind: 'split', effectiveOn, ratioNum, ratioDen })

describe('a split that takes the last shares', () => {
  test('counts as a sale and writes off the cost of the shares removed', () => {
    const b = ibBooks(cycle, [fill(1, 'buy', 9, 1_000_000n, D1)], [split(1, D2, 1, 10)], D3)
    expect(b).toMatchObject({ shares: 0, sells: 1, cashCents: 110_000, realizedCents: -90_000 })
    expect(b.avg).toBe(0n)
  })

  test('after a partial sale the write-off is the cost of the shares held then; the sale keeps its gain', () => {
    const fills = [fill(1, 'buy', 10, 1_000_000n, D1), fill(2, 'sell', 1, 1_100_000n, D2)]
    const b = ibBooks(cycle, fills, [split(1, D3, 1, 10)], '2026-12-10')
    expect(b).toMatchObject({ shares: 0, sells: 2, cashCents: 111_000, realizedCents: 1_000 - 90_000 })
  })

  test('the replay ends the cycle on the morning of the split', () => {
    const fills = [fill(1, 'buy', 9, 1_000_000n, D1)]
    const r = ibReplay({
      cycle, fills, corrections: [split(1, D2, 1, 10)], holds: [], priceSplits: [],
      closes: [{ date: D1, close: 1_000_000n }, { date: D2, close: 1_000_000n }], target: D3,
    })
    expect(r).toMatchObject({ kind: 'cycle-ended', date: D2 })
  })

  test('a split that leaves shares, or that meets no shares, changes neither sells nor realized', () => {
    const kept = ibBooks(cycle, [fill(1, 'buy', 10, 1_000_000n, D1)], [split(1, D2, 2, 1)], D3)
    expect(kept).toMatchObject({ shares: 20, sells: 0, realizedCents: 0 })
    const none = ibBooks(cycle, [], [split(1, D2, 1, 10)], D3)
    expect(none).toMatchObject({ shares: 0, sells: 0, realizedCents: 0 })
  })

  test('a reverse split that keeps a fraction of the shares is no sale and writes nothing off', () => {
    const b = ibBooks(cycle, [fill(1, 'buy', 15, 1_000_000n, D1)], [split(1, D2, 1, 10)], D3)
    expect(b).toMatchObject({ shares: 1, sells: 0, realizedCents: 0 })
    expect(b.avg).toBe(10_000_000n)
  })

  test('the engine version is 6', () => {
    expect(IB_ENGINE_VERSION).toBe(6)
  })
})
