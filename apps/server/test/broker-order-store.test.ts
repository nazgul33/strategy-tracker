import { expect, test } from 'bun:test'
import type { OrderState } from '@st/brokers'
import { storeRead } from '../src/domain/broker/order-store'
import { fakeBrokerOrderRepo, fakeRunBrokerRepo, newOrder, T } from './broker-domain-fakes'

const read = (...orders: OrderState[]) => ({ orders, reservations: [], day: '2026-12-18' })

const order = (over: Partial<OrderState> = {}): OrderState => ({
  ref: { orderNo: '1741400', orderDate: '2026-12-18' }, originalOrderNo: null, ticker: 'TQQQ', orderExchange: '0537', side: 'sell', type: 'limit', kind: 'new',
  shares: 10, filledShares: 0, cancelledShares: 0, price: 600_000n, avgFillPrice: null, filledAmount: 0n, fee: null, feeParts: null, status: 'open', refusal: null,
  placedAt: '2026-12-18 23:40:05', placedAtMs: T('2026-12-18T14:40:05Z'), fraction: false, ...over,
})

function setup() {
  const brokerOrderRepo = fakeBrokerOrderRepo()
  const runBrokerRepo = fakeRunBrokerRepo([{
    runId: 1, name: 'TQQQ A', ticker: 'TQQQ', strategyKey: 'mean-reversion', status: 'active', level: 'manual', createdAt: T('2026-12-01T15:00:00Z'), accountId: 1,
  }])
  const logs: string[] = []
  const deps = { repos: { brokerOrderRepo, runBrokerRepo }, log: (l: string) => logs.push(l) }
  return { brokerOrderRepo, logs, store: (...orders: OrderState[]) => storeRead(deps, 1, read(...orders)) }
}

const onDate = (orderDate: string, over: Partial<OrderState> = {}) => order({ ref: { orderNo: '1741400', orderDate }, ...over })

test('the same order under the next order date updates the stored row and inserts nothing', async () => {
  const s = setup()
  await s.store(onDate('2026-12-18'))
  await s.store(onDate('2026-12-19', { status: 'partly', filledShares: 4 }))
  expect(s.brokerOrderRepo.rows).toHaveLength(1)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ brokerOrderDate: '2026-12-18', status: 'partly', filledShares: 4 })
  expect(s.logs).toEqual(['broker order TQQQ 2026-12-19 #1741400: same order as the one stored under 2026-12-18'])
})

test('the same order under the previous order date is one order too, and a repeat read adds no row', async () => {
  const s = setup()
  await s.store(onDate('2026-12-19'))
  await s.store(onDate('2026-12-18'), onDate('2026-12-19'))
  await s.store(onDate('2026-12-18'))
  expect(s.brokerOrderRepo.rows.map((r) => r.brokerOrderDate)).toEqual(['2026-12-19'])
})

test('a final stored order that reads back under the other date shows its late fill', async () => {
  const s = setup()
  await s.store(onDate('2026-12-18'))
  await s.brokerOrderRepo.update(1, { final: true })
  await s.brokerOrderRepo.markTaken(1)
  expect(await s.store(onDate('2026-12-19', { status: 'filled', filledShares: 10 }))).toEqual([{ orderId: 1, extra: 10 }])
  expect(s.brokerOrderRepo.rows).toHaveLength(1)
})

test('a different price, share count, side, type, ticker or number is a new order', async () => {
  const others: Partial<OrderState>[] = [
    { price: 600_100n }, { shares: 9 }, { side: 'buy' }, { type: 'loc' }, { ticker: 'SOXL', orderExchange: '0066' }, { ref: { orderNo: '1741401', orderDate: '2026-12-18' } },
  ]
  for (const over of others) {
    const s = setup()
    await s.store(onDate('2026-12-17'))
    await s.store(onDate('2026-12-18', over))
    expect(s.brokerOrderRepo.rows).toHaveLength(2)
    expect(s.logs).toEqual([])
  }
})

test('two order dates apart is a new order', async () => {
  const s = setup()
  await s.store(onDate('2026-12-18'))
  await s.store(onDate('2026-12-20'))
  expect(s.brokerOrderRepo.rows.map((r) => r.brokerOrderDate)).toEqual(['2026-12-18', '2026-12-20'])
})

test('a final untaken order takes the new count with the fee rule of a live row, no warning, and keeps final_at, taken_at and the route', async () => {
  const s = setup()
  await s.store(onDate('2026-12-18', { status: 'partly', filledShares: 3, fee: 100n }))
  await s.brokerOrderRepo.update(1, { final: true, status: 'expired' })
  const before = { ...s.brokerOrderRepo.rows[0]! }
  expect(before).toMatchObject({ fee: 100n, feeShares: 3, takenAt: null, route: 'run' })

  expect(await s.store(onDate('2026-12-18', { status: 'partly', filledShares: 5 }))).toEqual([])
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'partly', filledShares: 5, fee: 100n, feeShares: 3, finalAt: before.finalAt, takenAt: null, route: 'run', runId: before.runId })
  expect(s.logs).toEqual(['broker order TQQQ 2026-12-18 #1741400: 2 more shares filled before it was taken in'])

  expect(await s.store(onDate('2026-12-18', { status: 'partly', filledShares: 6, fee: 250n }))).toEqual([])
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ filledShares: 6, fee: 250n, feeShares: 6, takenAt: null })

  // the same count again, or a lower one, changes nothing and logs nothing more
  expect(await s.store(onDate('2026-12-18', { status: 'partly', filledShares: 6, fee: 250n }), onDate('2026-12-19', { status: 'partly', filledShares: 4 }))).toEqual([])
  expect(s.brokerOrderRepo.rows).toHaveLength(1)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ filledShares: 6, fee: 250n, feeShares: 6 })
  expect(s.logs.filter((l) => l.includes('before it was taken in'))).toHaveLength(2)
})

const placed = (korea: string) => ({ placedAt: korea, placedAtMs: T(`${korea.replace(' ', 'T')}+09:00`) })

test("a new order takes Meritz's order date as its trade date, whatever its placed time", async () => {
  // 20:05 New York on 12-17, 12:00 New York on 12-18, and no placed time
  for (const over of [placed('2026-12-18 10:05:03'), placed('2026-12-19 02:00:03'), { placedAtMs: null }]) {
    const s = setup()
    await s.store(onDate('2026-12-18', over))
    expect(s.brokerOrderRepo.rows.map((r) => r.tradeDate)).toEqual(['2026-12-18'])
  }
})

test('an order stored under the old trade date is updated in place when read again', async () => {
  const s = setup()
  const evening = placed('2026-12-18 10:05:03')
  await s.brokerOrderRepo.insert(newOrder({
    runId: 1, tradeDate: '2026-12-17', status: 'open', filledShares: 0, placedAt: evening.placedAtMs, fee: null, feeShares: null,
  }))
  await s.store(onDate('2026-12-18', { ...evening, status: 'partly', filledShares: 1 }))
  expect(s.brokerOrderRepo.rows).toHaveLength(1)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ tradeDate: '2026-12-17', filledShares: 1 })
})

test('an order date that is not a trading day is stored as it comes, with one log line', async () => {
  const s = setup()
  await s.store(onDate('2026-12-19'))
  await s.store(onDate('2026-12-19'))
  expect(s.brokerOrderRepo.rows.map((r) => r.tradeDate)).toEqual(['2026-12-19'])
  expect(s.logs.filter((l) => l.endsWith(': order date is not a NYSE trading day'))).toHaveLength(1)
  expect(s.logs).toHaveLength(1)
})
