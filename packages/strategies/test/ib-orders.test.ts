import { describe, test, expect } from 'bun:test'
import { ibPlan } from '@st/strategies/infinite-buying'
import type { IbCycleParams, IbDayKind, IbBooks, IbFrac, IbMorning, IbOrder, IbOrderKind, IbShaping } from '@st/strategies/infinite-buying'

const S: IbShaping = { takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30 }
const cycle = (splits: 20 | 30 | 40, poolCents: number, volatilityPpm: number): IbCycleParams => ({ startDate: '2026-12-07', poolCents, surplusCents: 0, splits, volatilityPpm, costPpm: 0 })
const morning = (kind: IbDayKind, books: Partial<IbBooks>, t: IbFrac = { num: 0n, den: 1n }, extra: Partial<IbMorning> = {}): IbMorning => ({
  date: '2026-12-08', kind, t, mode: 'normal', reverseDay: 0, reverseEnteredOn: null, reverseReason: null, reverseOnPrice: false,
  lastClose: null, prevCloses: [], warnings: [],
  books: { shares: 0, avg: 0n, cashCents: 0, feesCents: 0, realizedCents: 0, buys: 0, sells: 0, t: { num: 0n, den: 1n }, ...books },
  ...extra,
})
const prices = (orders: IbOrder[], kind: IbOrderKind): bigint[] => orders.filter((o) => o.kind === kind).map((o) => o.price!)
const buysOf = (orders: IbOrder[]) => orders.filter((o) => o.side === 'buy')
const sellsOf = (orders: IbOrder[]) => orders.filter((o) => o.side === 'sell')

const soxl = (price: bigint, shaping: IbShaping = { ...S, takeProfitPpm: 200_000 }, costPpm = 0) =>
  ibPlan(morning('first-half', { shares: 8, avg: 608_600n, cashCents: 950_000 }, { num: 1n, den: 1n }),
    { cycle: cycle(20, 1_000_000, 200_000), ref: { price, source: 'premarket' }, shaping, costPpm })
const planAt = (price: bigint) => soxl(price)
const firstBuy = (cashCents: number, price = 459_300n, shaping: IbShaping = S, poolCents = 2_471_560) =>
  ibPlan(morning('first-buy', { cashCents }), { cycle: cycle(40, poolCents, 150_000), ref: { price, source: 'premarket' }, shaping, costPpm: 0 })

describe('ib orders: the author\'s tables', () => {
  test('first buy: the author\'s TQQQ table (B 617.89, close 45.93, +12%)', () => {
    const p = ibPlan(morning('first-buy', { cashCents: 2_471_560 }), { cycle: cycle(40, 2_471_560, 150_000), ref: { price: 459_300n, source: 'premarket' }, shaping: { ...S, firstBigPpm: 120_000 }, costPpm: 0 })
    expect(p.orders[0]).toEqual({ side: 'buy', type: 'loc', kind: 'main', price: 514_400n, shares: 12, remarks: [] })
    expect(prices(p.orders, 'ladder')).toEqual([475_300n, 441_300n, 411_900n, 386_100n, 363_400n, 343_200n, 325_200n])
    expect(p.orders.filter((o) => o.side === 'sell')).toEqual([])
    expect(p.starPrice).toBeNull()
    expect(p.starPpm).toBeNull()
    expect(p.buyAmountCents).toBe(61_789)
  })
  test('first half: the author\'s SOXL table (B 500, average 60.86, T 1 of 20)', () => {
    const p = soxl(600_000n)
    expect(p.starPrice).toBe(718_100n)
    expect(p.starPpm).toBe(180_000)
    expect(p.buyAmountCents).toBe(50_000)
    expect(buysOf(p.orders).map((o) => [o.kind, o.price, o.shares])).toEqual([
      ['main', 718_000n, 3], ['average', 608_600n, 5], ['ladder', 555_500n, 1], ['ladder', 500_000n, 1], ['ladder', 454_500n, 1],
    ])
    expect(sellsOf(p.orders)).toEqual([
      { side: 'sell', type: 'loc', kind: 'quarter', price: 718_100n, shares: 2, remarks: [] },
      { side: 'sell', type: 'limit', kind: 'take-profit', price: 730_400n, shares: 6, remarks: [] },
    ])
  })
  test('big number: the same day at a 55.00 reference price', () => {
    const buys = buysOf(planAt(550_000n).orders)
    expect(buys[0]).toEqual({ side: 'buy', type: 'loc', kind: 'main', price: 632_500n, shares: 3, remarks: ['big-number'] })
    expect(buys.slice(1).map((o) => o.price)).toEqual([608_600n, 555_500n, 500_000n, 454_500n, 416_600n])
  })
  test('second half: the author\'s table (B 568.50, 141 shares, T 32.81 of 40)', () => {
    const m = morning('second-half', { shares: 141, avg: 658_800n, cashCents: 408_752 }, { num: 3281n, den: 100n })
    const p = ibPlan(m, { cycle: cycle(40, 2_274_000, 150_000), ref: { price: 480_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(buysOf(p.orders).map((o) => [o.kind, o.price, o.shares])).toEqual([
      ['main', 595_400n, 9], ['ladder', 568_500n, 1], ['ladder', 516_800n, 1], ['ladder', 473_700n, 1], ['ladder', 437_300n, 1], ['ladder', 406_000n, 1], ['ladder', 379_000n, 1], ['ladder', 355_300n, 1],
    ])
    expect(sellsOf(p.orders).map((o) => [o.kind, o.price, o.shares])).toEqual([['quarter', 595_500n, 35], ['take-profit', 757_700n, 106]])
  })
  test('big number merges every row above it (B 1000, average 39.71, reference 30.00)', () => {
    const m = morning('first-half', { shares: 281, avg: 397_100n, cashCents: 1_275_300 }, { num: 7247n, den: 1000n })
    const p = ibPlan(m, { cycle: cycle(20, 2_000_000, 150_000), ref: { price: 300_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
    const buys = buysOf(p.orders)
    expect(buys[0]).toEqual({ side: 'buy', type: 'loc', kind: 'main', price: 345_000n, shares: 28, remarks: ['big-number'] })
    expect(buys).toHaveLength(20)
    expect(buys[1]!.price).toBe(344_800n)
    expect(buys.at(-1)!.price).toBe(212_700n)
    expect(sellsOf(p.orders).map((o) => [o.price, o.shares, o.remarks])).toEqual([[413_500n, 70, ['above-range']], [456_700n, 211, ['above-range']]])
  })
})

describe('ib orders: settings and sizing', () => {
  test('the first-buy main row with the default 10% is 50.52 x 12', () => {
    expect(firstBuy(2_471_560).orders[0]).toMatchObject({ kind: 'main', price: 505_200n, shares: 12 })
  })
  test('take-profit as LOC; fewer than 4 shares give no quarter row and one take-profit row for all', () => {
    const loc = soxl(600_000n, { ...S, takeProfitPpm: 200_000, takeProfitType: 'loc' })
    expect(sellsOf(loc.orders).map((o) => [o.kind, o.type])).toEqual([['quarter', 'loc'], ['take-profit', 'loc']])
    const m = morning('first-half', { shares: 3, avg: 608_600n, cashCents: 513_120 }, { num: 1n, den: 1n })
    const p = ibPlan(m, { cycle: cycle(20, 1_000_000, 200_000), ref: { price: 600_000n, source: 'premarket' }, shaping: { ...S, takeProfitPpm: 200_000 }, costPpm: 0 })
    expect(sellsOf(p.orders)).toEqual([{ side: 'sell', type: 'limit', kind: 'take-profit', price: 730_400n, shares: 3, remarks: [] }])
  })
  test('fee sizing: 1% fee on the first-half case', () => {
    const p = soxl(600_000n, { ...S, takeProfitPpm: 200_000 }, 10_000)
    const buys = buysOf(p.orders)
    expect(buys[0]).toMatchObject({ kind: 'main', price: 718_000n, shares: 3 })
    expect(buys[1]).toMatchObject({ kind: 'average', price: 608_600n, shares: 5 })
    expect(buys[2]).toMatchObject({ kind: 'ladder', price: 550_000n, shares: 1 })
    expect(p.buyAmountCents).toBe(50_000)
  })
  test('forced minimum: one share dearer than the unit is bought with a remark and a warning', () => {
    const p = firstBuy(100_000, 459_300n, S, 100_000)
    expect(p.orders[0]).toEqual({ side: 'buy', type: 'loc', kind: 'main', price: 505_200n, shares: 1, remarks: ['forced-minimum'] })
    expect(p.warnings).toContain('forced-minimum')
  })
  test('no cash: no buy rows and a warning, nothing throws', () => {
    for (const cash of [1_000, 0, -500]) {
      const p = firstBuy(cash)
      expect(p.orders).toEqual([])
      expect(p.warnings).toContain('no-cash')
      expect(p.buyAmountCents).toBe(0)
    }
  })
  test('no cash with shares held: the sells are still placed', () => {
    const m = morning('first-half', { shares: 8, avg: 608_600n, cashCents: 0 }, { num: 1n, den: 1n })
    const p = ibPlan(m, { cycle: cycle(20, 1_000_000, 200_000), ref: { price: 600_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(buysOf(p.orders)).toEqual([])
    expect(sellsOf(p.orders).map((o) => o.kind)).toEqual(['quarter', 'take-profit'])
    expect(p.warnings).toContain('no-cash')
  })
  test('N − T of 1 or less: the buy amount is all the cash', () => {
    const m = morning('second-half', { shares: 10, avg: 100_000n, cashCents: 6_000 }, { num: 39n, den: 2n })
    const p = ibPlan(m, { cycle: cycle(20, 200_000, 150_000), ref: { price: 100_000n, source: 'premarket' }, shaping: S, costPpm: 10_000 })
    expect(p.buyAmountCents).toBe(6_000)
    expect(buysOf(p.orders).length).toBeGreaterThan(0)
    expect(p.explain.find((s) => s.code === 'buy-amount')!.params.source).toBe('all-cash')
  })
  test('the average row is left out when it would have no shares', () => {
    const m = morning('first-half', { shares: 1, avg: 60_000n, cashCents: 10_000 }, { num: 3n, den: 5n })
    const p = ibPlan(m, { cycle: cycle(20, 20_000, 200_000), ref: { price: 60_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(prices(p.orders, 'average')).toEqual([])
    expect(p.orders[0]).toMatchObject({ kind: 'main', shares: 1, remarks: ['forced-minimum'] })
  })
})

describe('ib orders: ladder and remarks', () => {
  test('ladderMaxRows cuts the ladder', () => {
    expect(prices(firstBuy(2_471_560, 459_300n, { ...S, ladderMaxRows: 3 }).orders, 'ladder')).toHaveLength(3)
    expect(prices(firstBuy(2_471_560, 459_300n, { ...S, ladderMaxRows: 0 }).orders, 'ladder')).toEqual([])
  })
  test('a ladder deeper than the acceptance range marks the rows below it', () => {
    const p = firstBuy(2_471_560, 459_300n, { ...S, ladderCoverPpm: 500_000 })
    const low = 459_300n * 700_000n
    const ladder = p.orders.filter((o) => o.kind === 'ladder')
    expect(ladder.some((o) => o.price! * 1_000_000n < low)).toBe(true)
    for (const o of ladder) expect(o.remarks).toEqual(o.price! * 1_000_000n < low ? ['below-range'] : [])
  })
})

describe('ib orders: the edge of the acceptance range', () => {
  const edge = { ...S, takeProfitPpm: 200_000, acceptancePpm: 250_000 }
  const takeProfit = (ref: bigint) => sellsOf(soxl(ref, edge).orders).find((o) => o.kind === 'take-profit')!
  const lowest = (ref: bigint) => buysOf(soxl(ref, edge).orders).filter((o) => o.kind === 'ladder').at(-1)!

  test('a sell priced exactly at the top of the range is not marked; one a myriadth over it is', () => {
    expect(takeProfit(584_320n)).toMatchObject({ price: 730_400n, remarks: [] })
    expect(takeProfit(584_319n)).toMatchObject({ price: 730_400n, remarks: ['above-range'] })
  })
  test('a buy priced exactly at the bottom of the range is not marked; one a myriadth under it is', () => {
    expect(lowest(606_000n)).toMatchObject({ price: 454_500n, remarks: [] })
    expect(lowest(606_001n)).toMatchObject({ price: 454_500n, remarks: ['below-range'] })
  })
})

describe('ib orders: other days and references', () => {
  test('held and cycle-ended mornings give no orders', () => {
    for (const kind of ['held', 'cycle-ended'] as const) {
      const p = ibPlan(morning(kind, { shares: 8, avg: 608_600n, cashCents: 513_120 }), { cycle: cycle(20, 1_000_000, 200_000), ref: { price: 600_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
      expect(p).toMatchObject({ kind, orders: [], starPrice: null, starPpm: null, buyAmountCents: 0 })
      expect(p.explain).toEqual([{ code: 'mode', params: { kind } }])
    }
  })
  test('a reference of 0 or below throws', () => {
    const m = morning('first-buy', { cashCents: 2_471_560 })
    const input = { cycle: cycle(40, 2_471_560, 150_000), ref: { price: 459_300n, source: 'premarket' as const }, shaping: S, costPpm: 0 }
    expect(() => ibPlan(m, { ...input, ref: { price: 0n, source: 'premarket' } })).toThrow('ref.price must be above 0')
    expect(() => ibPlan(m, { ...input, ref: { price: -1n, source: 'premarket' } })).toThrow('ref.price must be above 0')
    expect(() => ibPlan(m, { ...input, ref: { price: 1n, source: 'premarket' } })).not.toThrow()
  })
  test('the morning\'s warnings come first', () => {
    const m = morning('first-buy', { cashCents: 100_000 }, undefined, { warnings: ['missing-close'] })
    const p = ibPlan(m, { cycle: cycle(40, 100_000, 150_000), ref: { price: 459_300n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(p.warnings).toEqual(['missing-close', 'forced-minimum'])
  })
})
