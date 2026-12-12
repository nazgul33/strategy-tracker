import { describe, test, expect } from 'bun:test'
import { ibPlan } from '@st/strategies/infinite-buying'
import type { IbCycleParams, IbMorning, IbOrder, IbShaping } from '@st/strategies/infinite-buying'

const S: IbShaping = { takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30 }
const cycle = (splits: 20 | 30 | 40): IbCycleParams => ({ startDate: '2026-12-07', poolCents: 2_274_000, surplusCents: 0, splits, volatilityPpm: 200_000, costPpm: 0 })
const five = [486_200n, 486_200n, 486_200n, 486_200n, 486_200n]

const reverse = (o: { reverseDay?: number; shares?: number; cashCents?: number; prevCloses?: bigint[] } = {}): IbMorning => ({
  date: '2026-12-08', kind: 'reverse', t: { num: 3950n, den: 100n }, mode: 'reverse', reverseDay: o.reverseDay ?? 2,
  reverseEnteredOn: '2026-12-07', reverseReason: 't', reverseOnPrice: false, lastClose: 486_200n, prevCloses: o.prevCloses ?? five, warnings: [],
  books: { shares: o.shares ?? 190, avg: 600_000n, cashCents: o.cashCents ?? 217_788, feesCents: 0, realizedCents: 0, buys: 1, sells: 0, t: { num: 0n, den: 1n } },
})
const run = (m: IbMorning, price = 400_000n, splits: 20 | 40 = 40) => ibPlan(m, { cycle: cycle(splits), ref: { price, source: 'premarket' }, shaping: S, costPpm: 0 })
const buysOf = (orders: IbOrder[]) => orders.filter((o) => o.side === 'buy')
const sellsOf = (orders: IbOrder[]) => orders.filter((o) => o.side === 'sell')

describe('ib reverse mode orders', () => {
  test('gap-closes warns on a reverse day only', () => {
    expect(run({ ...reverse(), gapCloses: true }).warnings).toContain('gap-closes')
    expect(run(reverse()).warnings).not.toContain('gap-closes')
    expect(run({ ...reverse(), kind: 'second-half', mode: 'normal', gapCloses: true }).warnings).not.toContain('gap-closes')
  })
  test('day 2: a quarter-cash buy with its ladder and one LOC sell', () => {
    const p = run(reverse())
    expect(buysOf(p.orders).map((o) => [o.kind, o.price, o.shares])).toEqual([
      ['reverse-buy', 486_100n, 11], ['ladder', 453_700n, 1], ['ladder', 418_800n, 1], ['ladder', 388_900n, 1], ['ladder', 362_900n, 1],
      ['ladder', 340_200n, 1], ['ladder', 320_200n, 1], ['ladder', 302_400n, 1], ['ladder', 286_500n, 1],
    ])
    expect(sellsOf(p.orders)).toEqual([{ side: 'sell', type: 'loc', kind: 'reverse-sell', price: 486_200n, shares: 9, remarks: [] }])
    expect(p.kind).toBe('reverse')
    expect(p.starPrice).toBe(486_200n)
    expect(p.starPpm).toBeNull()
    expect(p.buyAmountCents).toBe(54_447)
  })
  test('day 2 with T 32.81 of 40: the quarter is capped at cash ÷ (N − T)', () => {
    const m = { ...reverse(), t: { num: 3281n, den: 100n } }
    const p = run(m)
    expect(buysOf(p.orders).map((o) => [o.kind, o.price, o.shares])).toEqual([
      ['reverse-buy', 486_100n, 6], ['ladder', 432_700n, 1], ['ladder', 378_600n, 1], ['ladder', 336_500n, 1], ['ladder', 302_900n, 1],
    ])
    expect(sellsOf(p.orders)).toEqual([{ side: 'sell', type: 'loc', kind: 'reverse-sell', price: 486_200n, shares: 9, remarks: [] }])
    expect(p.buyAmountCents).toBe(30_290)
    expect(p.explain.find((s) => s.code === 'buy-amount')!.params).toEqual({ source: 'quarter-capped', amount: '302.90', feePpm: 0, net: '302.90' })
  })
  test('day 1: one market-on-close sell and no buy', () => {
    const p = run(reverse({ reverseDay: 1 }))
    expect(p.orders).toEqual([{ side: 'sell', type: 'moc', kind: 'reverse-sell', price: null, shares: 9, remarks: [] }])
    expect(p.buyAmountCents).toBe(0)
  })
  test('too little cash for one share: the same single market-on-close sell', () => {
    const p = run(reverse({ reverseDay: 3, cashCents: 100 }))
    expect(p.orders).toEqual([{ side: 'sell', type: 'moc', kind: 'reverse-sell', price: null, shares: 9, remarks: [] }])
    expect(p.warnings).not.toContain('no-cash')
  })
  test('the sell quantity: 200 -> 10, 190 -> 9, 181 -> 9, 172 -> 8 on 40 splits; 198 -> 19 on 20; 5 -> 1', () => {
    const qty = (shares: number, splits: 20 | 40) => sellsOf(run(reverse({ shares }), 400_000n, splits).orders)[0]!.shares
    expect([200, 190, 181, 172].map((s) => qty(s, 40))).toEqual([10, 9, 9, 8])
    expect(qty(198, 20)).toBe(19)
    expect(qty(5, 40)).toBe(1)
  })
  test('a reference far below the star caps the buy at the big number', () => {
    const buys = buysOf(run(reverse(), 300_000n).orders)
    expect(buys[0]).toMatchObject({ kind: 'reverse-buy', price: 345_000n, remarks: ['big-number'] })
    expect(buys.every((o) => o.price! <= 345_000n)).toBe(true)
    expect(sellsOf(run(reverse(), 300_000n).orders)[0]!.remarks).toEqual(['above-range'])
  })
  test('two closes only: the star is their mean and the plan warns', () => {
    const p = run(reverse({ prevCloses: [480_000n, 490_000n] }))
    expect(sellsOf(p.orders)[0]!.price).toBe(485_000n)
    expect(p.warnings).toContain('short-closes')
  })
  test('no closes at all: no orders and a missing-close warning', () => {
    const p = run(reverse({ prevCloses: [] }))
    expect(p.orders).toEqual([])
    expect(p.warnings).toContain('missing-close')
  })
})
