import { test, expect } from 'bun:test'
import type { BrokerFillRow } from '../src/domain/broker/repo-types'
import { groupFills, ibRowsOf, mrRowsOf, vrRowsOf } from '../src/domain/broker/pending-rows'
import { mrFills, orderRow, T } from './broker-domain-fakes'

const fills = (over: Partial<BrokerFillRow>[] = []): BrokerFillRow[] => mrFills(over).map((f, i) => ({ ...f, id: 101 + i, brokerOrderId: 1 }))

test('a final order becomes one pending row per order and price, shares summed, the fee on the first', () => {
  const order = orderRow()
  const rows = mrRowsOf(7, order, groupFills(order, fills()))
  expect(rows).toEqual([
    { runId: 7, ticker: 'TQQQ', captureId: null, bucketIdx: null, brokerFillId: 101, side: 'sell', shares: 6, price: 600_000n, fee: 5, filledOn: '2026-12-18', status: 'pending' },
    { runId: 7, ticker: 'TQQQ', captureId: null, bucketIdx: null, brokerFillId: 103, side: 'sell', shares: 4, price: 600_500n, fee: 0, filledOn: '2026-12-18', status: 'pending' },
  ])
})

test('later rows of an order with a known fee carry 0; with local costs the first row is 6', () => {
  const order = orderRow({ fee: 552n })
  expect(groupFills(order, fills()).map((g) => g.feeCents)).toEqual([6, 0])
  expect(groupFills(orderRow({ fee: 512n }), fills()).map((g) => g.feeCents)).toEqual([5, 0])
})

test('a fee seen at fewer filled shares than the final count is unknown, and every row fee is null', () => {
  const order = orderRow({ fee: 300n, feeShares: 6 })
  expect(groupFills(order, fills()).map((g) => g.feeCents)).toEqual([null, null])
  expect(mrRowsOf(7, order, groupFills(order, fills())).map((r) => r.fee)).toEqual([null, null])
})

test('history rows bring no fee: every row is null', () => {
  const order = orderRow({ fee: null, feeShares: null })
  expect(groupFills(order, fills()).map((g) => g.feeCents)).toEqual([null, null])
})

test('VR rows carry the order columns', () => {
  const order = orderRow({ ticker: 'SOXL', side: 'buy', type: 'loc', price: 200_000n, shares: 3, filledShares: 3, fee: 300n, feeShares: 3, placedAt: T('2026-12-18T14:40:05Z') })
  const f: BrokerFillRow[] = [{ id: 55, brokerOrderId: 1, execNo: '1', shares: 3, price: 199_800n, fee: 3, filledAt: T('2026-12-19T00:00:00Z') }]
  expect(vrRowsOf(9, order, groupFills(order, f))).toEqual([{
    runId: 9, captureId: null, brokerFillId: 55, side: 'buy', shares: 3, price: 199_800n, fee: 3, filledOn: '2026-12-18', dateRead: true, dupPrice: null,
    orderPrice: 200_000n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:40:05',
  }])
  expect(ibRowsOf(9, order, groupFills(order, f))).toEqual([{
    runId: 9, captureId: null, brokerFillId: 55, side: 'buy', shares: 3, price: 199_800n, fee: 3, filledOn: '2026-12-18', dateRead: true, dupPrice: null, orderPrice: 200_000n,
  }])
  expect(vrRowsOf(9, orderRow({ type: 'loc', placedAt: null }), groupFills(order, f))[0]!.orderTime).toBeNull()
})

test('market, MOC and MOO rows store a null order price on VR and IB', () => {
  for (const type of ['market', 'moc', 'moo'] as const) {
    const order = orderRow({ type, price: null, side: 'buy' })
    const g = groupFills(order, fills())
    expect(vrRowsOf(1, order, g).map((r) => r.orderPrice)).toEqual([null, null])
    expect(ibRowsOf(1, order, g).map((r) => r.orderPrice)).toEqual([null, null])
  }
  const loo = orderRow({ type: 'loo', price: 201_000n })
  expect(ibRowsOf(1, loo, groupFills(loo, fills()))[0]!.orderPrice).toBe(201_000n)
})

test('fee rounding is half up to cents and zero stays zero', () => {
  const one = fills().slice(0, 1)
  const cents = (fee: bigint) => groupFills(orderRow({ fee, feeShares: 10 }), one)[0]!.feeCents
  expect(cents(150n)).toBe(2)
  expect(cents(149n)).toBe(1)
  expect(cents(0n)).toBe(0)
})

test('a group splits by New York day', () => {
  const split = fills([{}, { filledAt: T('2026-12-19T15:00:00Z') }, {}])
  const groups = groupFills(orderRow(), split)
  expect(groups.map((g) => [g.filledOn, g.shares, g.price, g.firstFillId, g.feeCents])).toEqual([
    ['2026-12-18', 3, 600_000n, 101, 5], ['2026-12-19', 3, 600_000n, 102, 0], ['2026-12-18', 4, 600_500n, 103, 0],
  ])
  // a fill after New York midnight belongs to the next day
  expect(groupFills(orderRow(), fills([{ filledAt: T('2026-12-19T04:59:59Z') }, { filledAt: T('2026-12-19T05:00:00Z') }]).slice(0, 2)).map((g) => g.filledOn)).toEqual(['2026-12-18', '2026-12-19'])
})
