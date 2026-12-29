import { test, expect } from 'bun:test'
import { fakeFill, fakeOwnerOrder, fakeRollDay } from '@st/brokers/fake'
import type { OrderStatus } from '@st/brokers'
import { accountRun, syncSetup, T } from './broker-domain-fakes'

const BEFORE_CLOCK = T('2026-12-19T00:52:00Z') // 19:52 New York on 12-18
const BY_CLOCK = T('2026-12-19T01:00:00Z') // 20:00 New York on 12-18

/** Placed 20:05 New York on 12-17, so Meritz dates it 12-18. */
const evening = {
  orderNo: '1741315', orderDate: '2026-12-18', ticker: 'SOXL', side: 'buy' as const, type: 'loc' as const, price: 200_000n, shares: 3,
  placedAt: '2026-12-18 10:05:03',
}

/** 2 of the 3 shares filled that same New York evening, then the status Meritz shows. */
function partFilled(status: OrderStatus) {
  const s = syncSetup([accountRun(1, 'SOXL', 'value-rebalancing')])
  const order = fakeOwnerOrder(s.broker, evening)
  fakeFill(s.broker, evening.orderNo, [
    { execNo: '1', shares: 1, price: 199_800n, filledAt: '2026-12-18 10:06:00' }, { execNo: '2', shares: 1, price: 199_800n, filledAt: '2026-12-18 10:06:01' },
  ])
  order.status = status
  return s
}

test('an evening order dated the next trading day is not final on its first sync', async () => {
  const s = syncSetup([accountRun(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker, evening)
  expect((await s.sync(T('2026-12-18T01:06:00Z'))).final).toBe(0) // 20:06 New York on 12-17
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ tradeDate: '2026-12-18', status: 'open', finalAt: null })
})

test('an order Meritz ended is final at once with status expired and its filled shares are taken in', async () => {
  const s = partFilled('expired')
  expect(await s.sync(BEFORE_CLOCK)).toMatchObject({ final: 1, waiting: [{ runId: 1, ticker: 'SOXL', n: 1 }] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'expired', filledShares: 2 })
  expect(s.brokerOrderRepo.rows[0]!.finalAt).not.toBeNull()
  expect(s.pending.vr).toMatchObject([{ shares: 2, filledOn: '2026-12-18' }])
})

test('an order read open and then ended by Meritz becomes final once, with one Pending entry', async () => {
  const s = syncSetup([accountRun(1, 'SOXL', 'value-rebalancing')])
  const order = fakeOwnerOrder(s.broker, evening)
  expect((await s.sync(T('2026-12-18T01:06:00Z'))).final).toBe(0)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'open', finalAt: null })
  fakeFill(s.broker, evening.orderNo, [{ execNo: '1', shares: 2, price: 199_800n, filledAt: '2026-12-18 10:06:00' }])
  order.status = 'expired'
  expect(await s.sync(BEFORE_CLOCK)).toMatchObject({ final: 1, waiting: [{ runId: 1, ticker: 'SOXL', n: 1 }] })
  const { finalAt } = s.brokerOrderRepo.rows[0]!
  fakeRollDay(s.broker)
  expect(await s.sync(BY_CLOCK)).toMatchObject({ final: 0, waiting: [], late: [] })
  expect(s.brokerOrderRepo.rows).toMatchObject([{ status: 'expired', filledShares: 2, finalAt }])
  expect(finalAt).not.toBeNull()
  expect(s.pending.vr).toMatchObject([{ shares: 2, filledOn: '2026-12-18' }])
})

test('an order Meritz never marks still ends by the clock', async () => {
  const s = partFilled('partly')
  expect((await s.sync(BEFORE_CLOCK)).final).toBe(0)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'partly', finalAt: null })
  expect((await s.sync(BY_CLOCK)).final).toBe(1)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'expired', filledShares: 2 })
})
