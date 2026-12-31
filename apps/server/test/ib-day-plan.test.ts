import { expect, test } from 'bun:test'
import { ibPlan, type IbDayKind, type IbMorning, type IbOrderKind } from '@st/strategies/infinite-buying'
import { splitOrders, unionOrders } from '../src/domain/ib/day-plan'
import { DAY_ORDERS, order } from './ib-assumed-fixture'

test('the limit take-profit is the limit part, everything else the close part', () => {
  const { limit, close } = splitOrders(DAY_ORDERS)
  expect(limit.map((o) => o.kind)).toEqual(['take-profit'])
  expect(close.map((o) => o.kind)).toEqual(['main', 'average', 'quarter'])
  expect(unionOrders(limit, close)).toEqual(DAY_ORDERS)
})

test('a take-profit of type loc and a reverse day belong to the close part', () => {
  const loc = [order('sell', 'loc', 'quarter', 331_000n, 25), order('sell', 'loc', 'take-profit', 362_000n, 75)]
  expect(splitOrders(loc)).toEqual({ limit: [], close: loc })
  const reverse = [order('sell', 'moc', 'reverse-sell', null, 10)]
  expect(splitOrders(reverse)).toEqual({ limit: [], close: reverse })
})

// A stored day is read back as the close orders then the limit orders: for the engine's own lists that is the list as planned.
const morningOf = (kind: IbDayKind, t: bigint, over: Partial<IbMorning> = {}): IbMorning => ({
  date: '2026-12-08', kind, t: { num: t, den: 1n }, mode: kind === 'reverse' ? 'reverse' : 'normal', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  reverseOnPrice: false, lastClose: 486_200n, prevCloses: [486_200n, 486_200n, 486_200n, 486_200n, 486_200n], warnings: [],
  books: { shares: 190, avg: 600_000n, cashCents: 950_000, feesCents: 0, realizedCents: 0, buys: 1, sells: 0, t: { num: t, den: 1n } },
  ...over,
})
const planned = (m: IbMorning, price: bigint) => ibPlan(m, {
  cycle: { startDate: '2026-12-01', poolCents: 2_000_000, surplusCents: 0, splits: 40, volatilityPpm: 200_000, costPpm: 0 },
  ref: { price, source: 'premarket' }, costPpm: 0,
  shaping: { takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30 },
}).orders

test.each<[string, IbMorning, IbOrderKind[]]>([
  ['a normal day', morningOf('first-half', 4n), ['main', 'average', 'ladder', 'quarter', 'take-profit']],
  ['the last turn of the pool (all cash)', morningOf('second-half', 39n), ['main', 'ladder', 'quarter', 'take-profit']],
  ['a reverse day on quarter cash, which the engine plans with no take-profit', morningOf('reverse', 39n, { reverseDay: 2 }), ['reverse-buy', 'ladder', 'reverse-sell']],
  ['the first reverse day', morningOf('reverse', 39n, { reverseDay: 1 }), ['reverse-sell']],
])('%s: the two parts joined are the engine\'s list in its own order', (_, morning, kinds) => {
  const orders = planned(morning, 600_000n)
  expect([...new Set(orders.map((o) => o.kind))]).toEqual(kinds)
  const { limit, close } = splitOrders(orders)
  expect(limit.map((o) => o.kind)).toEqual(kinds.includes('take-profit') ? ['take-profit'] : [])
  expect(unionOrders(limit, close)).toEqual(orders)
})
