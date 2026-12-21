import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder, fakeOwnerReservation } from '@st/brokers/fake'
import { newOrder, T } from './broker-domain-fakes'
import { CHAT, run, soxl, SOXL_FILL, tqqq, TQQQ_FILLS, sweepSetup } from './broker-sweep-fixture'

test('an mPOP run answers { broker: null } and an unknown run null', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  expect(await s.panel.panel(9)).toEqual({ broker: null })
  expect(await s.panel.panel(99)).toBeNull()
})

test("an account run lists today's orders and the asks it is a candidate for", async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion'), run(3, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', TQQQ_FILLS, 512n)
  fakeOwnerReservation(s.broker(), { reservationNo: '55', date: '2026-12-18', ticker: 'SOXL', side: 'buy', type: 'limit', price: 550_000n, shares: 2, firstDay: '2026-12-18', lastDay: '2026-12-31' })
  await s.sweeps.sweep('close')
  const a = (await s.panel.panel(1))!.broker!
  expect(a.account).toEqual({ id: 1, nickname: 'Main US', platform: 'meritz', accountLast4: '7801' })
  expect(a.level).toBe('manual')
  expect(a.live).toBe('off')
  expect(a.asks).toEqual([{ orderId: 2, brokerOrderNo: '1741400', ticker: 'TQQQ', side: 'sell', filledShares: 10, avgPrice: 600_200n }])
  expect(a.orders).toEqual([])
  expect(a.reservations).toEqual([])
  expect((await s.panel.panel(3))!.broker!.reservations).toMatchObject([{ brokerOrderNo: '55', side: 'buy', type: 'limit', price: 550_000n, shares: 2, startsOn: '2026-12-18', endsOn: '2026-12-31' }])
  // the other candidate sees the ask; a run on another ticker does not
  expect((await s.panel.panel(2))!.broker!.asks.map((x) => x.orderId)).toEqual([2])
  expect((await s.panel.panel(3))!.broker!.asks).toEqual([])
})

test('a run with a routed order lists it as a wire row', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  await s.sweeps.sweep('close')
  const { orders } = (await s.panel.panel(1))!.broker!
  expect(orders).toEqual([{
    id: 1, brokerOrderNo: '1741315', tradeDate: '2026-12-18', side: 'buy', type: 'loc', price: 200_000n, shares: 3, filledShares: 3, status: 'filled',
    origin: 'owner', placedAt: '2026-12-18 14:40:05', unrouted: false,
  }])
})

test("a closed run's panel lists its orders and no asks", async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  await s.sweeps.sweep('close')
  const id = await s.brokerOrderRepo.insert(newOrder({ ticker: 'SOXL', side: 'buy', type: 'loc', price: 200_000n, shares: 3, filledShares: 3, brokerOrderNo: '1741999', route: 'asked' }))
  await s.brokerOrderRepo.update(id, { final: true })
  expect((await s.panel.panel(1))!.broker!.asks.map((a) => a.orderId)).toEqual([id])
  s.runBrokerRepo.close(1)
  const closed = (await s.panel.panel(1))!.broker!
  expect(closed.asks).toEqual([])
  expect(closed.orders.map((o) => o.brokerOrderNo)).toEqual(['1741315'])
})

test("a closed run's panel still names a retired account", async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  await s.sweeps.sweep('close')
  s.runBrokerRepo.close(1)
  await s.accountRepo.retire(1)
  const broker = (await s.panel.panel(1))!.broker!
  expect(broker.account).toEqual({ id: 1, nickname: 'Main US', platform: 'meritz', accountLast4: '7801' })
  expect(broker.orders).toHaveLength(1)
})

test('an answer from the panel for its own run routes and sends the fills line', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', TQQQ_FILLS, 512n)
  await s.sweeps.sweep('close')
  s.sent.length = 0
  s.notes.length = 0
  expect(await s.panel.answer(2, 1, { route: 'run', runId: 2 })).toEqual({ kind: 'now', route: 'run', runId: 2, written: 2 })
  expect(s.sent.map((m) => m.text)).toEqual(['Run #2 TQQQ: 2 Meritz fills wait in Pending'])
  expect(s.notes).toEqual([{ runId: 2, chatId: CHAT, text: 'Run #2 TQQQ: 2 Meritz fills wait in Pending' }])
  // a second answer, from the other run's panel, is told the stored route and sends no line
  expect(await s.panel.answer(1, 1, { route: 'personal' })).toEqual({ kind: 'before', route: 'run', runId: 2 })
  expect(s.sent).toHaveLength(1)
})

test('a Personal answer sends no line, and a run that is not on the order\'s account and ticker finds no ask', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion'), run(3, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', TQQQ_FILLS, 512n)
  await s.sweeps.sweep('close')
  s.sent.length = 0
  expect(await s.panel.answer(3, 1, { route: 'personal' })).toEqual({ kind: 'no-ask' })
  expect(await s.panel.answer(99, 1, { route: 'personal' })).toEqual({ kind: 'no-ask' })
  expect(await s.panel.answer(1, 1, { route: 'personal' })).toEqual({ kind: 'now', route: 'personal' })
  expect(s.sent).toEqual([])
})

async function askedTqqq(runs: Parameters<typeof sweepSetup>[0]) {
  const s = await sweepSetup(runs)
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', TQQQ_FILLS, 512n)
  await s.sweeps.sweep('close')
  s.sent.length = 0
  return s
}

test("a run answer from a panel must name the panel's own run: a mismatched run is stale and the order stays asked", async () => {
  const s = await askedTqqq([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  expect(await s.panel.answer(1, 1, { route: 'run', runId: 2 })).toEqual({ kind: 'stale' })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'asked', runId: null, takenAt: null })
  expect(s.pending.mr).toEqual([])
  expect(s.sent).toEqual([])
  expect(await s.panel.answer(1, 1, { route: 'run', runId: 1 })).toMatchObject({ kind: 'now', route: 'run', runId: 1 })
})

test('a closed panel run cannot answer, Personal included, and the order stays asked', async () => {
  const s = await askedTqqq([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  s.runBrokerRepo.close(1)
  expect(await s.panel.answer(1, 1, { route: 'personal' })).toEqual({ kind: 'stale' })
  expect(await s.panel.answer(1, 1, { route: 'run', runId: 1 })).toEqual({ kind: 'stale' })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'asked', takenAt: null })
})

test('a run that is not a candidate of the order cannot answer it', async () => {
  const s = await askedTqqq([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion'), run(3, 'TQQQ', 'mean-reversion', { createdAt: Date.parse('2026-12-19T15:00:00Z') })])
  expect(await s.panel.answer(3, 1, { route: 'personal' })).toEqual({ kind: 'stale' })
  expect(await s.panel.answer(3, 1, { route: 'run', runId: 3 })).toEqual({ kind: 'stale' })
  expect(s.brokerOrderRepo.rows[0]!.route).toBe('asked')
})

test('an order answered already is told its stored route to any panel run, closed ones included', async () => {
  const s = await askedTqqq([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  await s.panel.answer(2, 1, { route: 'run', runId: 2 })
  s.runBrokerRepo.close(1)
  expect(await s.panel.answer(1, 1, { route: 'personal' })).toEqual({ kind: 'before', route: 'run', runId: 2 })
})

test('an order and a reservation that no run owns yet are listed on every candidate run, marked unrouted', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion'), run(3, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeOwnerOrder(s.broker(), soxl)
  fakeOwnerReservation(s.broker(), { reservationNo: '77', date: '2026-12-18', ticker: 'TQQQ', side: 'buy', type: 'limit', price: 550_000n, shares: 2, firstDay: '2026-12-18', lastDay: '2026-12-31' })
  await s.sweeps.sweep('close')
  await s.brokerOrderRepo.insert(newOrder({ brokerOrderNo: '1741888', route: 'personal', status: 'open', filledShares: 0 }))
  for (const id of [1, 2]) {
    const { orders, reservations } = (await s.panel.panel(id))!.broker!
    expect(orders.map((o) => [o.brokerOrderNo, o.unrouted])).toEqual([['1741400', true]])
    expect(reservations.map((r) => [r.brokerOrderNo, r.unrouted])).toEqual([['77', true]])
  }
  // the SOXL run owns its order: listed, not unrouted
  expect((await s.panel.panel(3))!.broker!.orders.map((o) => [o.brokerOrderNo, o.unrouted])).toEqual([['1741315', false]])
  // a closed run lists none
  s.runBrokerRepo.close(2)
  const closed = (await s.panel.panel(2))!.broker!
  expect(closed.orders).toEqual([])
  expect(closed.reservations).toEqual([])
})

test('an unrouted order is listed only on the runs that are candidates by the link day, and only for the panel day or while open', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion'), run(3, 'TQQQ', 'mean-reversion', { createdAt: T('2026-12-19T15:00:00Z') })])
  fakeOwnerOrder(s.broker(), tqqq)
  await s.sweeps.sweep('close')
  expect((await s.panel.panel(1))!.broker!.orders.map((o) => o.unrouted)).toEqual([true])
  // run 3 was linked the day after the order's trade date: not a candidate
  expect((await s.panel.panel(3))!.broker!.orders).toEqual([])
  // an older day: listed while it is open, gone once it is final
  const old = await s.brokerOrderRepo.insert(newOrder({ brokerOrderNo: '1741700', tradeDate: '2026-12-10', brokerOrderDate: '2026-12-10', route: 'none', status: 'open', filledShares: 0 }))
  expect((await s.panel.panel(1))!.broker!.orders.map((o) => o.brokerOrderNo)).toEqual(['1741400', '1741700'])
  expect((await s.panel.panel(3))!.broker!.orders).toEqual([])
  await s.brokerOrderRepo.update(old, { final: true })
  expect((await s.panel.panel(1))!.broker!.orders.map((o) => o.brokerOrderNo)).toEqual(['1741400'])
})
