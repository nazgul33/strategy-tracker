import { expect, test } from 'bun:test'
import { fakePlatform, makeFakeBroker, type FakeSeed } from '../src/fake/fake'
import { fakeDeps } from './meritz-fetch'

const open = (seed: FakeSeed) => fakePlatform(makeFakeBroker(seed)).open!({ accountNumber: '1234', credentials: {} }, fakeDeps())
const orders = (...dates: string[]) => dates.map((orderDate) => ({ ref: { orderNo: orderDate, orderDate } })) as FakeSeed['history']
const reservations = (...days: [string, string][]) => days.map(([firstDay, lastDay]) => ({ firstDay, lastDay })) as FakeSeed['reservations']

test('ordersBetween keeps the history orders dated inside the range, both ends included', async () => {
  const s = open({ history: orders('2026-12-16', '2026-12-17', '2026-12-19', '2026-12-20') })
  expect((await s.ordersBetween('2026-12-17', '2026-12-19')).map((o) => o.ref.orderDate)).toEqual(['2026-12-17', '2026-12-19'])
})

test('reservations keeps those whose days overlap the range, a day shared at either end included', async () => {
  const s = open({ reservations: reservations(['2026-12-10', '2026-12-13'], ['2026-12-10', '2026-12-14'], ['2026-12-18', '2026-12-22'], ['2026-12-19', '2026-12-22']) })
  expect((await s.reservations('2026-12-14', '2026-12-18')).map((r) => [r.firstDay, r.lastDay]))
    .toEqual([['2026-12-10', '2026-12-14'], ['2026-12-18', '2026-12-22']])
})
