import { describe, test, expect } from 'bun:test'
import { ibBooks } from '@st/strategies/infinite-buying'
import type { IbCycleParams, IbDayPlace, IbFill } from '@st/strategies/infinite-buying'

const cycle: IbCycleParams = { startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0 }
const DAY = '2026-12-08'
// 10 shares at 40 the day before, so that the order of the day's buy and sell moves the average.
const held: IbFill = { id: 1, side: 'buy', shares: 10, price: 400_000n, feeCents: 0, filledOn: '2026-12-07' }
const buy = (id: number, place?: IbDayPlace): IbFill => ({ id, side: 'buy', shares: 10, price: 500_000n, feeCents: 0, filledOn: DAY, ...(place ? { place } : {}) })
const sell = (id: number, place?: IbDayPlace): IbFill => ({ id, side: 'sell', shares: 4, price: 520_000n, feeCents: 0, filledOn: DAY, ...(place ? { place } : {}) })

// buy then sell: (10 x 40 + 10 x 50) / 20 = 45; sell then buy: (6 x 40 + 10 x 50) / 16 = 46.25
const BUY_THEN_SELL = 450_000n
const SELL_THEN_BUY = 462_500n

describe('a fill\'s place in its day orders the books', () => {
  test('a sell before the close is applied before the close buy, whatever the ids', () => {
    expect(ibBooks(cycle, [held, buy(5), sell(9, 'before-close')], []).avg).toBe(SELL_THEN_BUY)
  })
  test('with every fill at the close the order is by id', () => {
    expect(ibBooks(cycle, [held, buy(5), sell(9)], []).avg).toBe(BUY_THEN_SELL)
    expect(ibBooks(cycle, [held, buy(5, 'close'), sell(9, 'close')], []).avg).toBe(BUY_THEN_SELL)
    expect(ibBooks(cycle, [held, buy(9), sell(5)], []).avg).toBe(SELL_THEN_BUY)
  })
  test('a sell after the close is applied after the close buy even with the lower id', () => {
    expect(ibBooks(cycle, [held, buy(5), sell(1, 'after-close')], []).avg).toBe(BUY_THEN_SELL)
  })
  test('the place decides before the id: an after-close fill is behind a close fill of a higher id', () => {
    expect(ibBooks(cycle, [held, sell(2, 'after-close'), buy(9)], []).avg).toBe(BUY_THEN_SELL)
    expect(ibBooks(cycle, [held, sell(2, 'before-close'), buy(1_000)], []).avg).toBe(SELL_THEN_BUY)
  })
  test('a booked after-close fill comes after an assumed close fill (its id is far above)', () => {
    const assumedBuy: IbFill = { ...buy(2_000_000_000) }
    expect(ibBooks(cycle, [held, sell(3, 'after-close'), assumedBuy], []).avg).toBe(BUY_THEN_SELL)
  })
  test('a correction of the day comes before every fill of it, whatever its place', () => {
    const books = ibBooks(cycle, [held, buy(5, 'before-close')], [{ id: 1, kind: 'manual', effectiveOn: DAY, shares: 2, avgPrice: 300_000n }])
    expect(books).toMatchObject({ shares: 12, avg: 466_667n })
  })
})
