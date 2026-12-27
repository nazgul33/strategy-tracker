import { test, expect } from 'bun:test'
import { fakeOwnerOrder, fakePlatform, fakeRollDay, fakeFill, makeFakeBroker } from '@st/brokers/fake'
import type { PlatformDeps } from '@st/brokers'
import { readAccount, readFrom, sessionDayOf, panelDayOf } from '../src/domain/broker/account-read'

function deps(): PlatformDeps {
  let token: { token: string; expiresAt: number } | null = null
  return {
    fetch: (() => { throw new Error('no network') }) as unknown as typeof fetch, now: () => 1_000, sleep: async () => {}, log: () => {},
    tokenStore: { get: async () => token, put: async (t) => { token = t }, clear: async () => { token = null } },
  }
}
const open = (broker: ReturnType<typeof makeFakeBroker>) => fakePlatform(broker).open!({ accountNumber: '1234567801', credentials: {} }, deps())
const order = (orderNo: string, orderDate: string, placedAt: string) => ({
  orderNo, orderDate, ticker: 'SOXL', side: 'buy' as const, type: 'loc' as const, price: 200_000n, shares: 3, placedAt,
})

test("a sync reads today's orders and the history from the trading day before, keeping one row per order", async () => {
  const broker = makeFakeBroker()
  fakeOwnerOrder(broker, order('1', '2026-12-17', '2026-12-17 23:40:05'))
  fakeOwnerOrder(broker, order('2', '2026-12-18', '2026-12-18 23:40:05'))
  fakeRollDay(broker)
  // order 2 is also in today's list now, with a newer status
  const today = fakeOwnerOrder(broker, order('2', '2026-12-18', '2026-12-18 23:40:05'))
  fakeFill(broker, '2', [{ execNo: '1', shares: 3, price: 199_800n, filledAt: '2026-12-19 06:00:00' }], 300n)
  expect(today.status).toBe('filled')
  const read = await readAccount(open(broker), '2026-12-18', '2026-12-17')
  expect(read.day).toBe('2026-12-18')
  expect(read.orders.map((o) => [o.ref.orderNo, o.status, o.fee])).toEqual([['2', 'filled', 300n], ['1', 'open', null]])
  expect(broker.calls.filter((c) => c !== 'close')).toEqual(['todayOrders', 'ordersBetween:2026-12-17:2026-12-19', 'reservations:2026-12-04:2026-12-19'])
})

test('readFrom: an older order not final widens the window, at most 7 days; startup reads 7 days back', () => {
  expect(readFrom('2026-12-18', null, 'sweep', null)).toBe('2026-12-17')
  expect(readFrom('2026-12-18', '2026-12-17', 'sweep', null)).toBe('2026-12-17')
  expect(readFrom('2026-12-18', '2026-12-18', 'sweep', null)).toBe('2026-12-17')
  expect(readFrom('2026-12-18', '2026-12-14', 'sweep', null)).toBe('2026-12-14')
  expect(readFrom('2026-12-18', '2026-12-01', 'sweep', null)).toBe('2026-12-11')
  expect(readFrom('2026-12-18', null, 'startup', null)).toBe('2026-12-11')
  expect(readFrom('2026-12-21', null, 'sweep', null)).toBe('2026-12-18')
})

test('readFrom goes back to the day of the last good read, at most 7 days', () => {
  expect(readFrom('2026-12-18', null, 'sweep', '2026-12-15')).toBe('2026-12-15')
  expect(readFrom('2026-12-18', null, 'sweep', '2026-12-01')).toBe('2026-12-11')
  expect(readFrom('2026-12-18', null, 'sweep', '2026-12-18')).toBe('2026-12-17')
  expect(readFrom('2026-12-18', '2026-12-14', 'sweep', '2026-12-16')).toBe('2026-12-14')
  expect(readFrom('2026-12-18', '2026-12-16', 'sweep', '2026-12-14')).toBe('2026-12-14')
  expect(readFrom('2026-12-18', null, 'startup', '2026-12-15')).toBe('2026-12-11')
})

test('sessionDayOf is the latest New York trading day on or before the instant', () => {
  expect(sessionDayOf(Date.parse('2026-12-18T21:20:00Z'))).toBe('2026-12-18')
  expect(sessionDayOf(Date.parse('2026-12-19T01:10:00Z'))).toBe('2026-12-18')
  expect(sessionDayOf(Date.parse('2026-12-19T17:00:00Z'))).toBe('2026-12-18')
  expect(sessionDayOf(Date.parse('2026-12-20T17:00:00Z'))).toBe('2026-12-18')
  expect(sessionDayOf(Date.parse('2026-12-25T15:00:00Z'))).toBe('2026-12-24')
})

test('panelDayOf is the latest trading day whose session began at 04:00 New York', () => {
  const day = (iso: string) => panelDayOf(Date.parse(iso))
  expect(day('2026-12-19T17:00:00Z')).toBe('2026-12-18') // Saturday
  expect(day('2026-12-20T14:00:00Z')).toBe('2026-12-18') // Sunday
  expect(day('2026-12-21T08:59:00Z')).toBe('2026-12-18') // Monday 03:59
  expect(day('2026-12-21T09:00:00Z')).toBe('2026-12-21') // Monday 04:00
  expect(day('2026-12-21T23:30:00Z')).toBe('2026-12-21')
  expect(day('2026-12-22T04:59:00Z')).toBe('2026-12-21') // Monday 23:59 New York
  expect(day('2026-12-25T15:00:00Z')).toBe('2026-12-24') // Christmas, closed
  expect(day('2026-12-24T08:59:00Z')).toBe('2026-12-23')
  expect(day('2026-12-24T09:00:00Z')).toBe('2026-12-24')
})
