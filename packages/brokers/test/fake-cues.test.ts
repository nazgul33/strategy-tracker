import { expect, test } from 'bun:test'
import * as fakeModule from '../src/fake/fake'
import {
  fakeCancel, fakeFill, fakeOwnerOrder, fakeOwnerReservation, fakePlatform, fakeRefuse, fakeRollDay, makeFakeBroker,
} from '../src/fake/fake'
import type { PlatformDeps } from '../src/types'

function deps(withSocket = false): PlatformDeps {
  let token: { token: string; expiresAt: number } | null = null
  return {
    fetch: (() => { throw new Error('no network') }) as unknown as typeof fetch,
    now: () => 1_000, sleep: async () => {}, log: () => {},
    tokenStore: { get: async () => token, put: async (t) => { token = t }, clear: async () => { token = null } },
    ...(withSocket ? { WebSocket: class {} as unknown as NonNullable<PlatformDeps['WebSocket']> } : {}),
  }
}

const account = { accountNumber: '1234567801', credentials: {} }
const order = { orderNo: '1741400', orderDate: '2026-12-18' as const, ticker: 'TQQQ', side: 'sell' as const, type: 'limit' as const, price: 600_000n, shares: 10, placedAt: '2026-12-18 23:40:05' }

test('an owner order shows in todayOrders, open, with its parsed time', async () => {
  const broker = makeFakeBroker({ symbols: { TQQQ: { ticker: 'TQQQ', orderExchange: '0537', priceExchange: 'OQ' } } })
  fakeOwnerOrder(broker, order)
  const [o] = await fakePlatform(broker).open!(account, deps()).todayOrders()
  expect(o!.status).toBe('open')
  expect(o!.orderExchange).toBe('0537')
  expect(o!.placedAtMs).toBe(Date.UTC(2026, 11, 18, 14, 40, 5))
  expect(o!.fee).toBeNull()
})

test('fakeFill fills partly then fully and sets the fee', async () => {
  const broker = makeFakeBroker()
  fakeOwnerOrder(broker, order)
  const s = fakePlatform(broker).open!(account, deps())
  fakeFill(broker, '1741400', [
    { execNo: '1', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:00' },
    { execNo: '2', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:01' },
  ])
  expect((await s.todayOrders())[0]!.status).toBe('partly')
  fakeFill(broker, '1741400', [{ execNo: '3', shares: 4, price: 600_500n, filledAt: '2026-12-19 06:00:02' }], 512n)
  const o = (await s.todayOrders())[0]!
  expect(o.status).toBe('filled')
  expect(o.filledShares).toBe(10)
  expect(o.fee).toBe(512n)
  expect(o.filledAmount).toBe(6n * 600_000n + 4n * 600_500n)
  const ex = await s.executions(o.ref)
  expect(ex.map((e) => e.execNo)).toEqual(['1', '2', '3'])
  expect(ex[0]!.filledAtMs).toBe(Date.UTC(2026, 11, 18, 21, 0, 0))
})

test("fakeRollDay moves today's orders to history, where ordersBetween finds them by order date, with fee null", async () => {
  const broker = makeFakeBroker()
  fakeOwnerOrder(broker, order)
  fakeFill(broker, '1741400', [{ execNo: '1', shares: 10, price: 600_000n, filledAt: '2026-12-19 06:00:00' }], 512n)
  fakeRollDay(broker)
  const s = fakePlatform(broker).open!(account, deps())
  expect(await s.todayOrders()).toEqual([])
  const found = await s.ordersBetween('2026-12-18', '2026-12-18')
  expect(found.map((o) => o.ref.orderNo)).toEqual(['1741400'])
  expect(found[0]!.fee).toBeNull()
  expect(found[0]!.feeParts).toBeNull()
  expect(found[0]!.status).toBe('filled')
  expect(await s.ordersBetween('2026-12-19', '2026-12-19')).toEqual([])
})

test('fakeCancel leaves the filled shares and marks the order cancelled', async () => {
  const broker = makeFakeBroker()
  fakeOwnerOrder(broker, order)
  fakeFill(broker, '1741400', [{ execNo: '1', shares: 4, price: 600_000n, filledAt: '2026-12-19 06:00:00' }])
  fakeCancel(broker, '1741400')
  const o = (await fakePlatform(broker).open!(account, deps()).todayOrders())[0]!
  expect(o.status).toBe('cancelled')
  expect(o.filledShares).toBe(4)
  expect(o.cancelledShares).toBe(6)
})

test('fakeRefuse marks the order refused with the reason', async () => {
  const broker = makeFakeBroker()
  fakeOwnerOrder(broker, order)
  fakeRefuse(broker, '1741400', 'no cash')
  const o = (await fakePlatform(broker).open!(account, deps()).todayOrders())[0]!
  expect([o.status, o.refusal]).toEqual(['refused', 'no cash'])
})

test('an owner reservation shows in reservations for overlapping dates', async () => {
  const broker = makeFakeBroker()
  fakeOwnerReservation(broker, {
    reservationNo: 'R1', date: '2026-12-18', ticker: 'SOXL', side: 'buy', type: 'loc', price: 200_000n, shares: 3,
    firstDay: '2026-12-21', lastDay: '2026-12-23',
  })
  const s = fakePlatform(broker).open!(account, deps())
  expect((await s.reservations('2026-12-22', '2026-12-30')).map((r) => r.ref.reservationNo)).toEqual(['R1'])
  expect(await s.reservations('2026-12-24', '2026-12-30')).toEqual([])
})

test('the fake platform offers no way to place, change or cancel an order', () => {
  const s = fakePlatform(makeFakeBroker()).open!(account, deps(true))
  expect(Object.keys(s).sort()).toEqual([
    'check', 'cash', 'holdings', 'resolve', 'todayOrders', 'ordersBetween', 'executions', 'reservations', 'notices', 'close',
  ].sort())
  const names = Object.keys(fakeModule)
  for (const bad of ['place', 'modify', 'cancelOrder']) expect(names).not.toContain(bad)
})
