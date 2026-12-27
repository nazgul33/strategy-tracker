import { test, expect } from 'bun:test'
import { fakeFill, fakeOwnerOrder, fakeOwnerReservation, fakePlatform, fakeRefuse, fakeRollDay, makeFakeBroker } from '@st/brokers/fake'
import type { PlatformDeps } from '@st/brokers'
import type { AccountRun } from '../src/domain/broker/repo-types'
import { syncAccount } from '../src/domain/broker/sync'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo, T } from './broker-domain-fakes'

const ACCOUNT = { id: 1, platform: 'meritz' }
const SWEEP = T('2026-12-18T21:20:00Z') // 16:20 New York
const EVENING = T('2026-12-19T01:00:00Z') // 20:00 New York
const MIDDAY = T('2026-12-18T15:00:00Z')
const SYMBOLS = {
  SOXL: { ticker: 'SOXL', orderExchange: '0066', priceExchange: 'AX' },
  TQQQ: { ticker: 'TQQQ', orderExchange: '0537', priceExchange: 'OQ' },
}

const run = (runId: number, ticker: string, strategyKey: string, over: Partial<AccountRun> = {}): AccountRun & { accountId: number } => ({
  runId, name: `${ticker} ${runId}`, ticker, strategyKey, status: 'active', level: 'manual', createdAt: T('2026-12-01T15:00:00Z'), accountId: 1, ...over,
})

function setup(runs: (AccountRun & { accountId: number })[]) {
  const broker = makeFakeBroker({ symbols: SYMBOLS })
  let token: { token: string; expiresAt: number } | null = null
  const pdeps: PlatformDeps = {
    fetch: (() => { throw new Error('no network') }) as unknown as typeof fetch, now: () => 1_000, sleep: async () => {}, log: () => {},
    tokenStore: { get: async () => token, put: async (t) => { token = t }, clear: async () => { token = null } },
  }
  const session = fakePlatform(broker).open!({ accountNumber: '1234567801', credentials: {} }, pdeps)
  const runBrokerRepo = fakeRunBrokerRepo(runs)
  const brokerOrderRepo = fakeBrokerOrderRepo()
  const brokerFillRepo = fakeBrokerFillRepo()
  const pending = fakePendingRepos()
  const logs: string[] = []
  let now = MIDDAY
  const deps = {
    repos: { runBrokerRepo, brokerOrderRepo, brokerFillRepo, pendingRepo: pending.pendingRepo, vrPendingRepo: pending.vrPendingRepo, ibPendingRepo: pending.ibPendingRepo },
    log: (l: string) => logs.push(l), now: () => now,
  }
  const sync = (at: number, reason: 'sweep' | 'startup' = 'sweep') => { now = at; return syncAccount(deps, ACCOUNT, session, reason).then(({ from: _from, ...rest }) => rest) }
  const executionReads = () => broker.calls.filter((c) => c.startsWith('executions:')).length
  return { broker, session, brokerOrderRepo, brokerFillRepo, pending, logs, sync, executionReads, runBrokerRepo }
}

const soxl = { orderNo: '1741315', orderDate: '2026-12-18', ticker: 'SOXL', side: 'buy' as const, type: 'loc' as const, price: 200_000n, shares: 3, placedAt: '2026-12-18 23:40:05' }
const tqqq = { orderNo: '1741400', orderDate: '2026-12-18', ticker: 'TQQQ', side: 'sell' as const, type: 'limit' as const, price: 600_000n, shares: 10, placedAt: '2026-12-18 23:40:05' }
const SOXL_FILL = [{ execNo: '1', shares: 3, price: 199_800n, filledAt: '2026-12-19 06:00:00' }]
const TQQQ_FILLS = [
  { execNo: '1', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:00' },
  { execNo: '2', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:01' },
  { execNo: '3', shares: 4, price: 600_500n, filledAt: '2026-12-19 06:00:02' },
]

test("an owner order on a run's ticker is stored with origin owner and the run's id at once", async () => {
  const s = setup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker, soxl)
  const result = await s.sync(MIDDAY)
  expect(result).toEqual({ final: 0, waiting: [], asks: [], late: [] })
  const [row] = s.brokerOrderRepo.rows
  expect(row).toMatchObject({
    accountId: 1, kind: 'order', origin: 'owner', runId: 1, route: 'run', ticker: 'SOXL', orderExchange: '0066', side: 'buy', type: 'loc', price: 200_000n,
    shares: 3, status: 'open', filledShares: 0, brokerOrderNo: '1741315', brokerOrderDate: '2026-12-18', tradeDate: '2026-12-18', placedAt: T('2026-12-18T14:40:05Z'),
    takenAt: null, finalAt: null,
  })
})

test("a filled order's fills reach Pending in one sync and the result names the run", async () => {
  const s = setup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker, soxl)
  await s.sync(MIDDAY)
  fakeFill(s.broker, '1741315', SOXL_FILL, 300n)
  const result = await s.sync(SWEEP)
  expect(result).toEqual({ final: 1, waiting: [{ runId: 1, ticker: 'SOXL', n: 1 }], asks: [], late: [] })
  expect(s.pending.vr).toEqual([{
    runId: 1, captureId: null, brokerFillId: 1, side: 'buy', shares: 3, price: 199_800n, fee: 3, filledOn: '2026-12-18', dateRead: true, dupPrice: null,
    orderPrice: 200_000n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:40:05',
  }])
  expect(s.brokerFillRepo.rows).toMatchObject([{ brokerOrderId: 1, execNo: '1', shares: 3, price: 199_800n, fee: 3, filledAt: T('2026-12-19T06:00:00+09:00') }])
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'filled', filledShares: 3, fee: 300n, feeShares: 3 })
  expect(s.brokerOrderRepo.rows[0]!.finalAt).not.toBeNull()
  expect(s.brokerOrderRepo.rows[0]!.takenAt).not.toBeNull()
})

test('a second sync of a taken order writes nothing', async () => {
  const s = setup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker, soxl)
  fakeFill(s.broker, '1741315', SOXL_FILL, 300n)
  expect((await s.sync(SWEEP)).waiting).toEqual([{ runId: 1, ticker: 'SOXL', n: 1 }])
  expect(s.executionReads()).toBe(1)
  expect(await s.sync(SWEEP + 60_000)).toEqual({ final: 0, waiting: [], asks: [], late: [] })
  expect(s.pending.vr).toHaveLength(1)
  expect(s.executionReads()).toBe(1)
  expect(s.brokerFillRepo.rows).toHaveLength(1)
})

test('an open order is not taken in, and the LOC rest expires at 20:00 with its partial fills taken in', async () => {
  const s = setup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker, { ...soxl, shares: 10 })
  fakeFill(s.broker, '1741315', [{ execNo: '1', shares: 4, price: 199_800n, filledAt: '2026-12-19 06:00:00' }])
  expect(await s.sync(SWEEP)).toEqual({ final: 0, waiting: [], asks: [], late: [] })
  expect(await s.sync(T('2026-12-19T00:59:59Z'))).toEqual({ final: 0, waiting: [], asks: [], late: [] })
  expect(s.pending.vr).toEqual([])
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'partly', filledShares: 4, finalAt: null, takenAt: null })
  expect(s.executionReads()).toBe(0)

  expect(await s.sync(EVENING)).toEqual({ final: 1, waiting: [{ runId: 1, ticker: 'SOXL', n: 1 }], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'expired', filledShares: 4 })
  expect(s.pending.vr).toMatchObject([{ shares: 4, price: 199_800n, fee: null, orderedShares: 10 }])
  expect(s.logs.filter((l) => l.includes('1741315'))).toHaveLength(1)

  // the broker still shows the order as partly filled; the stored end stays
  await s.sync(EVENING + 600_000)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'expired', filledShares: 4 })
  expect(s.pending.vr).toHaveLength(1)
})

test('two candidate runs: no rows, one ask once the order is final with fills, and no second ask on the next sync', async () => {
  const s = setup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  expect(await s.sync(MIDDAY)).toEqual({ final: 0, waiting: [], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'wait', runId: null })
  fakeFill(s.broker, '1741400', TQQQ_FILLS, 512n)
  expect(await s.sync(SWEEP)).toEqual({ final: 1, waiting: [], asks: [{ orderId: 1 }], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'asked', runId: null, takenAt: null })
  expect(s.brokerFillRepo.rows).toHaveLength(3)
  expect(s.pending.mr).toEqual([])
  expect(await s.sync(SWEEP + 60_000)).toEqual({ final: 0, waiting: [], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]!.route).toBe('asked')
  expect(s.executionReads()).toBe(1)
})

test('a waiting order that ends with no fills becomes none and is taken', async () => {
  const s = setup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  await s.sync(MIDDAY)
  fakeRefuse(s.broker, '1741400', 'no funds')
  expect(await s.sync(SWEEP)).toEqual({ final: 1, waiting: [], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'none', status: 'refused', refusalText: 'no funds' })
  expect(s.brokerOrderRepo.rows[0]!.takenAt).not.toBeNull()
  expect(s.executionReads()).toBe(0)
})

test('an order of type other, a fractional order and an order whose run is closed are stored and not taken in, with one log line each', async () => {
  const s = setup([run(1, 'SOXL', 'value-rebalancing'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, soxl)
  const other = fakeOwnerOrder(s.broker, { ...tqqq, orderNo: '1741500' })
  const frac = fakeOwnerOrder(s.broker, { ...tqqq, orderNo: '1741600' })
  other.type = 'other'
  frac.fraction = true
  await s.sync(MIDDAY)
  expect(s.brokerOrderRepo.rows.map((r) => [r.brokerOrderNo, r.route, r.type])).toEqual([['1741315', 'run', 'loc'], ['1741500', 'none', 'other'], ['1741600', 'none', 'limit']])
  s.runBrokerRepo.close(1)
  fakeFill(s.broker, '1741315', SOXL_FILL, 300n)
  fakeFill(s.broker, '1741500', TQQQ_FILLS, 512n)
  fakeFill(s.broker, '1741600', TQQQ_FILLS, 512n)
  const result = await s.sync(SWEEP)
  expect(result).toEqual({ final: 3, waiting: [], asks: [], late: [] })
  expect(s.pending.vr).toEqual([])
  expect(s.pending.mr).toEqual([])
  for (const no of ['1741315', '1741500', '1741600']) expect(s.logs.filter((l) => l.includes(no))).toHaveLength(1)
  expect(s.logs).toHaveLength(3)
  expect(s.brokerOrderRepo.rows.every((r) => r.takenAt !== null)).toBe(true)
})

test('an order known only from history is taken in with an unknown fee and one log line', async () => {
  const s = setup([run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  fakeFill(s.broker, '1741400', TQQQ_FILLS, 512n)
  fakeRollDay(s.broker)
  const result = await s.sync(T('2026-12-19T15:00:00Z'), 'startup')
  expect(result).toEqual({ final: 1, waiting: [{ runId: 2, ticker: 'TQQQ', n: 2 }], asks: [], late: [] })
  expect(s.pending.mr.map((r) => [r.shares, r.price, r.fee])).toEqual([[6, 600_000n, null], [4, 600_500n, null]])
  expect(s.logs.filter((l) => l.includes('1741400'))).toHaveLength(1)
})

test("an owner reservation is stored, and its daily order links to it only when one reservation matches", async () => {
  const s = setup([run(2, 'TQQQ', 'mean-reversion')])
  const res = { reservationNo: '7001', date: '2026-12-17', ticker: 'TQQQ', side: 'sell' as const, type: 'limit' as const, price: 600_000n, shares: 10, firstDay: '2026-12-17', lastDay: '2026-12-31' }
  fakeOwnerReservation(s.broker, res)
  fakeOwnerOrder(s.broker, tqqq)
  await s.sync(MIDDAY)
  const [reservation, daily] = [s.brokerOrderRepo.rows.find((r) => r.kind === 'reservation')!, s.brokerOrderRepo.rows.find((r) => r.kind === 'order')!]
  expect(reservation).toMatchObject({ origin: 'owner', brokerOrderNo: '7001', brokerOrderDate: '2026-12-17', ticker: 'TQQQ', startsOn: '2026-12-17', endsOn: '2026-12-31', status: 'open', route: 'run', runId: 2 })
  expect(daily.parentId).toBe(reservation.id)

  fakeOwnerReservation(s.broker, { ...res, reservationNo: '7002' })
  fakeOwnerOrder(s.broker, { ...tqqq, orderNo: '1741401' })
  await s.sync(MIDDAY + 60_000)
  const second = s.brokerOrderRepo.rows.find((r) => r.brokerOrderNo === '1741401')!
  expect(second.parentId).toBeNull()
  // a reservation is never taken in
  expect(s.brokerOrderRepo.rows.filter((r) => r.kind === 'reservation').every((r) => r.takenAt === null)).toBe(true)
})

test('a final order whose executions come back empty is left untaken and its fills are read again on the next sync', async () => {
  const s = setup([run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  fakeFill(s.broker, '1741400', TQQQ_FILLS, 512n)
  const full = s.broker.seed.executions!['1741400']!
  s.broker.seed.executions!['1741400'] = []
  expect(await s.sync(SWEEP)).toEqual({ final: 1, waiting: [], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'filled', takenAt: null })
  expect(s.brokerOrderRepo.rows[0]!.finalAt).not.toBeNull()
  expect(s.pending.mr).toEqual([])
  expect(s.logs.filter((l) => l.includes('1741400'))).toHaveLength(1)
  expect(s.executionReads()).toBe(1)

  s.broker.seed.executions!['1741400'] = full
  expect(await s.sync(SWEEP + 60_000)).toEqual({ final: 0, waiting: [{ runId: 2, ticker: 'TQQQ', n: 2 }], asks: [], late: [] })
  expect(s.executionReads()).toBe(2)
  expect(s.pending.mr.map((r) => [r.shares, r.price, r.fee])).toEqual([[6, 600_000n, 5], [4, 600_500n, 0]])
  expect(s.brokerOrderRepo.rows[0]!.takenAt).not.toBeNull()
  expect(s.logs.filter((l) => l.includes('1741400'))).toHaveLength(1)
})

test('executions that add up to less than the filled shares leave the order untaken, and an ask waits for the full set', async () => {
  const s = setup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  await s.sync(MIDDAY)
  fakeFill(s.broker, '1741400', TQQQ_FILLS, 512n)
  const full = s.broker.seed.executions!['1741400']!
  s.broker.seed.executions!['1741400'] = full.slice(0, 1)
  expect(await s.sync(SWEEP)).toEqual({ final: 1, waiting: [], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'wait', takenAt: null })
  expect(s.brokerFillRepo.rows).toHaveLength(1)
  s.broker.seed.executions!['1741400'] = full
  expect(await s.sync(SWEEP + 60_000)).toEqual({ final: 0, waiting: [], asks: [{ orderId: 1 }], late: [] })
  expect(s.brokerFillRepo.rows).toHaveLength(3)
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'asked', takenAt: null })
})

test('a final order with no filled shares and no executions is still taken with no rows', async () => {
  const s = setup([run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  await s.sync(MIDDAY)
  fakeRefuse(s.broker, '1741400', 'no funds')
  await s.sync(SWEEP)
  expect(s.brokerOrderRepo.rows[0]!.takenAt).not.toBeNull()
  expect(s.pending.mr).toEqual([])
  expect(s.logs).toEqual([])
})

test('a fill that Meritz shows after the app closed the order is reported once, logged, and never booked', async () => {
  const s = setup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker, soxl)
  await s.sync(MIDDAY)
  expect(await s.sync(EVENING)).toMatchObject({ final: 1, waiting: [], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'expired', filledShares: 0 })
  const closed = { ...s.brokerOrderRepo.rows[0]! }

  fakeFill(s.broker, '1741315', SOXL_FILL, 300n)
  expect(await s.sync(EVENING + 60_000)).toEqual({ final: 0, waiting: [], asks: [], late: [{ orderId: 1, extra: 3 }] })
  expect(s.logs.filter((l) => l.includes('more shares filled'))).toEqual(['broker order SOXL 2026-12-18 #1741315: 3 more shares filled after it was final'])
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({
    status: 'filled', filledShares: 3, finalAt: closed.finalAt, takenAt: closed.takenAt, route: closed.route, runId: closed.runId, fee: closed.fee, feeShares: closed.feeShares,
  })
  expect(s.pending.vr).toEqual([])
  expect(s.brokerFillRepo.rows).toEqual([])
  expect(s.executionReads()).toBe(0)

  expect(await s.sync(EVENING + 120_000)).toEqual({ final: 0, waiting: [], asks: [], late: [] })
  expect(s.logs.filter((l) => l.includes('more shares filled'))).toHaveLength(1)
})

test('an order first seen before its ticker had a run is worked out again at finality: one run takes it, two ask, none logs', async () => {
  const s = setup([])
  fakeOwnerOrder(s.broker, soxl)
  fakeOwnerOrder(s.broker, tqqq)
  fakeOwnerOrder(s.broker, { ...tqqq, orderNo: '1741500' })
  await s.sync(MIDDAY)
  expect(s.brokerOrderRepo.rows.map((r) => [r.brokerOrderNo, r.route, r.runId])).toEqual([['1741315', 'none', null], ['1741400', 'none', null], ['1741500', 'none', null]])
  // the owner creates the runs later the same New York day
  const created = T('2026-12-18T16:00:00Z')
  s.runBrokerRepo.runs.push(run(1, 'SOXL', 'value-rebalancing', { createdAt: created }), run(2, 'TQQQ', 'mean-reversion', { createdAt: created }), run(3, 'TQQQ', 'mean-reversion', { createdAt: created }))
  fakeFill(s.broker, '1741315', SOXL_FILL, 300n)
  fakeFill(s.broker, '1741400', TQQQ_FILLS, 512n)
  fakeRefuse(s.broker, '1741500', 'no funds')
  expect(await s.sync(SWEEP)).toEqual({ final: 3, waiting: [{ runId: 1, ticker: 'SOXL', n: 1 }], asks: [{ orderId: 2 }], late: [] })
  expect(s.brokerOrderRepo.rows.map((r) => [r.brokerOrderNo, r.route, r.runId, r.takenAt !== null])).toEqual([
    ['1741315', 'run', 1, true], ['1741400', 'asked', null, false], ['1741500', 'none', null, true],
  ])
  expect(s.pending.vr).toHaveLength(1)
  expect(s.pending.mr).toEqual([])
  expect(s.logs.filter((l) => l.includes('no run'))).toEqual([])
})

test('an order that still has no run at finality, with fills, is taken with one log line', async () => {
  const s = setup([])
  fakeOwnerOrder(s.broker, soxl)
  await s.sync(MIDDAY)
  fakeFill(s.broker, '1741315', SOXL_FILL, 300n)
  expect(await s.sync(SWEEP)).toEqual({ final: 1, waiting: [], asks: [], late: [] })
  expect(s.logs.filter((l) => l.includes('1741315'))).toEqual(['broker order SOXL 2026-12-18 #1741315 not taken in: no run'])
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'none', takenAt: expect.any(Number) })
  await s.sync(SWEEP + 60_000)
  expect(s.logs.filter((l) => l.includes('no run'))).toHaveLength(1)
})

test('a per-order failure logs the error kind, never its message', async () => {
  const s = setup([run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  fakeFill(s.broker, '1741400', TQQQ_FILLS, 512n)
  s.session.executions = async () => { throw new TypeError('rsp_msg: account 1234567801 refused') }
  expect(await s.sync(SWEEP)).toEqual({ final: 1, waiting: [], asks: [], late: [] })
  expect(s.logs).toEqual(['broker order TQQQ 2026-12-18 #1741400: sync failed: TypeError'])
  expect(s.brokerOrderRepo.rows[0]!.takenAt).toBeNull()
})

test('a short final order whose broker count grows takes the new count: stored at 5, executions read to 5, taken with 5 shares', async () => {
  const s = setup([run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker, tqqq)
  fakeFill(s.broker, '1741400', [
    { execNo: '1', shares: 2, price: 600_000n, filledAt: '2026-12-19 06:00:00' }, { execNo: '2', shares: 1, price: 600_000n, filledAt: '2026-12-19 06:00:01' },
  ])
  const list = s.broker.seed.executions!['1741400']!
  const hidden = list.pop()!
  expect(await s.sync(EVENING)).toEqual({ final: 1, waiting: [], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ status: 'expired', filledShares: 3, takenAt: null })
  expect(s.pending.mr).toEqual([])

  list.push(hidden)
  fakeFill(s.broker, '1741400', [{ execNo: '3', shares: 2, price: 600_500n, filledAt: '2026-12-19 06:00:02' }])
  const closed = { ...s.brokerOrderRepo.rows[0]! }
  expect(await s.sync(EVENING + 60_000)).toEqual({ final: 0, waiting: [{ runId: 2, ticker: 'TQQQ', n: 2 }], asks: [], late: [] })
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ filledShares: 5, finalAt: closed.finalAt, route: 'run', runId: 2 })
  expect(s.brokerOrderRepo.rows[0]!.takenAt).not.toBeNull()
  expect(s.pending.mr.reduce((n, r) => n + r.shares, 0)).toBe(5)
  expect(s.logs.filter((l) => l.includes('more shares filled before it was taken in'))).toEqual(['broker order TQQQ 2026-12-18 #1741400: 2 more shares filled before it was taken in'])
  await s.sync(EVENING + 120_000)
  expect(s.pending.mr.reduce((n, r) => n + r.shares, 0)).toBe(5)
})
