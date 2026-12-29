import type {
  AccountRun, BrokerFillRepo, BrokerFillRow, BrokerOrderPatch, BrokerOrderRepo, BrokerOrderRow, BrokerRoute, NewBrokerOrder, RunBrokerRepo,
} from '../src/domain/broker/repo-types'
import { fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import type { PlatformDeps } from '@st/brokers'
import { syncAccount } from '../src/domain/broker/sync'
import type { NewPending } from '../src/domain/repo-types'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import type { NewIbPending } from '../src/domain/ib/repo-types-pending'

/** In-memory broker repositories: the same rules as the real ones (unique order number, guarded take and answer, `final_at` once). */
export function fakeBrokerOrderRepo(clock: () => number = () => Date.now()): BrokerOrderRepo & { rows: BrokerOrderRow[] } {
  const rows: BrokerOrderRow[] = []
  let seq = 0
  const byId = (id: number) => rows.find((r) => r.id === id)
  const must = (id: number) => {
    const r = byId(id)
    if (!r) throw new Error(`no order ${id}`)
    return r
  }
  return {
    rows,
    async byNumber(accountId, kind, date, no) {
      return rows.find((r) => r.accountId === accountId && r.kind === kind && r.brokerOrderDate === date && r.brokerOrderNo === no) ?? null
    },
    async byNumberOnDates(accountId, no, dates) {
      return rows.filter((r) => r.accountId === accountId && r.kind === 'order' && r.brokerOrderNo === no && r.brokerOrderDate !== null && dates.includes(r.brokerOrderDate)).map((r) => ({ ...r }))
    },
    async insert(o: NewBrokerOrder) {
      const dup = rows.find((r) => r.accountId === o.accountId && r.kind === o.kind && r.brokerOrderDate === o.brokerOrderDate && r.brokerOrderNo === o.brokerOrderNo)
      if (dup) throw Object.assign(new Error('broker_orders_number_unique'), { code: 'ER_DUP_ENTRY', errno: 1062 })
      const now = clock()
      const id = ++seq
      rows.push({ ...o, id, askedAt: null, answeredAt: null, takenAt: null, finalAt: null, createdAt: now, updatedAt: now })
      return id
    },
    async update(id, patch: BrokerOrderPatch) {
      const r = must(id)
      const { final, ...rest } = patch
      Object.assign(r, rest)
      if (final && r.finalAt === null) r.finalAt = clock()
      r.updatedAt = clock()
    },
    async notFinal(accountId) { return rows.filter((r) => r.accountId === accountId && r.finalAt === null).map((r) => ({ ...r })) },
    async finalUntaken(accountId) {
      return rows.filter((r) => r.accountId === accountId && r.kind === 'order' && r.finalAt !== null && r.takenAt === null).map((r) => ({ ...r }))
    },
    async markTaken(id) {
      const r = must(id)
      if (r.takenAt !== null) return false
      r.takenAt = clock()
      return true
    },
    async setRoute(id, route: BrokerRoute, runId) {
      const r = must(id)
      r.route = route
      r.runId = runId
      if (route === 'asked' && r.askedAt === null) r.askedAt = clock()
    },
    async answer(id, to) {
      const r = must(id)
      if (r.route !== 'asked') return false
      r.route = to.route
      r.runId = to.route === 'run' ? to.runId : null
      r.answeredAt = clock()
      return true
    },
    async get(id) { const r = byId(id); return r ? { ...r } : null },
    async forRun(runId, tradeDate) { return rows.filter((r) => r.runId === runId && (r.tradeDate === tradeDate || r.finalAt === null)).map((r) => ({ ...r })) },
    async unroutedFor(accountId, ticker, tradeDate) {
      return rows.filter((r) => r.accountId === accountId && r.ticker === ticker && r.runId === null && (r.route === 'wait' || r.route === 'none')
        && (r.tradeDate === tradeDate || r.finalAt === null)).map((r) => ({ ...r }))
    },
    async asksFor(accountId, ticker) { return rows.filter((r) => r.accountId === accountId && r.ticker === ticker && r.route === 'asked').map((r) => ({ ...r })) },
    async liveReservations(accountId, day) {
      return rows.filter((r) => r.accountId === accountId && r.kind === 'reservation' && r.finalAt === null
        && (r.startsOn === null || r.startsOn <= day) && (r.endsOn === null || r.endsOn >= day)).map((r) => ({ ...r }))
    },
  }
}

export function fakeBrokerFillRepo(): BrokerFillRepo & { rows: BrokerFillRow[] } {
  const rows: BrokerFillRow[] = []
  let seq = 0
  const of = (orderId: number) => rows.filter((r) => r.brokerOrderId === orderId).sort((a, b) => a.execNo.length - b.execNo.length || (a.execNo < b.execNo ? -1 : 1)).map((r) => ({ ...r }))
  return {
    rows,
    async putMany(orderId, list) {
      for (const f of list) if (!rows.some((r) => r.brokerOrderId === orderId && r.execNo === f.execNo)) rows.push({ ...f, id: ++seq, brokerOrderId: orderId })
      return of(orderId)
    },
    async forOrder(orderId) { return of(orderId) },
  }
}

export interface FakeRunBrokerRepo extends RunBrokerRepo {
  runs: (AccountRun & { accountId: number })[]
  close(runId: number): void
}

export function fakeRunBrokerRepo(runs: (AccountRun & { accountId: number })[] = []): FakeRunBrokerRepo {
  return {
    runs,
    close(runId) { runs.find((r) => r.runId === runId)!.status = 'closed' },
    async get(runId) {
      const r = runs.find((x) => x.runId === runId)
      return r ? { runId, accountId: r.accountId, level: r.level, createdAt: r.createdAt } : null
    },
    async runsOnAccount(accountId) { return runs.filter((r) => r.accountId === accountId).map(({ accountId: _a, ...run }) => run) },
    async accountRuns() { return new Map(runs.map((r) => [r.runId, 'meritz'])) },
    async liveAccountIds() { return [...new Set(runs.filter((r) => r.status !== 'closed').map((r) => r.accountId))] },
    async accountHasRecords(accountId) { return runs.some((r) => r.accountId === accountId) },
  }
}

export function fakePendingRepos() {
  const mr: NewPending[] = []
  const vr: NewVrPending[] = []
  const ib: NewIbPending[] = []
  let seq = 0
  const ids = (rows: unknown[]) => rows.map(() => ++seq)
  return {
    mr, vr, ib,
    pendingRepo: { async insertMany(rows: NewPending[]) { mr.push(...rows); return ids(rows) } },
    vrPendingRepo: { async insertMany(rows: NewVrPending[]) { vr.push(...rows); return ids(rows) } },
    ibPendingRepo: { async insertMany(rows: NewIbPending[]) { ib.push(...rows); return ids(rows) } },
  }
}

export const T = (iso: string) => Date.parse(iso)

/** The MR owner order of the values table: TQQQ sell limit 10 @ 60.00. */
export function newOrder(over: Partial<NewBrokerOrder> = {}): NewBrokerOrder {
  return {
    accountId: 1, runId: null, kind: 'order', parentId: null, strategy: null, tradeDate: '2026-12-18', planRef: null, origin: 'owner', ticker: 'TQQQ',
    orderExchange: '0537', side: 'sell', type: 'limit', price: 600_000n, shares: 10, status: 'filled', filledShares: 10, brokerOrderNo: '1741400',
    brokerOrderDate: '2026-12-18', originalOrderNo: null, startsOn: null, endsOn: null, placedAt: T('2026-12-18T14:40:05Z'), route: 'run',
    refusalCode: null, refusalText: null, fee: 512n, feeShares: 10, ...over,
  }
}

export function orderRow(over: Partial<BrokerOrderRow> = {}): BrokerOrderRow {
  return { ...newOrder(), id: 1, askedAt: null, answeredAt: null, takenAt: null, finalAt: T('2026-12-18T21:20:00Z'), createdAt: 0, updatedAt: 0, ...over } as BrokerOrderRow
}

/** The three executions of the MR order: 3 + 3 @ 60.00 and 4 @ 60.05, all on New York 2026-12-18. */
export function mrFills(over: Partial<BrokerFillRow>[] = []): Omit<BrokerFillRow, 'id' | 'brokerOrderId'>[] {
  const base = [
    { execNo: '1', shares: 3, price: 600_000n, fee: null, filledAt: T('2026-12-18T21:00:00Z') },
    { execNo: '2', shares: 3, price: 600_000n, fee: null, filledAt: T('2026-12-18T21:00:01Z') },
    { execNo: '3', shares: 4, price: 600_500n, fee: null, filledAt: T('2026-12-18T21:00:02Z') },
  ]
  return base.map((b, i) => ({ ...b, ...(over[i] ?? {}) }))
}

export const accountRun = (runId: number, ticker: string, strategyKey: string, over: Partial<AccountRun> = {}): AccountRun & { accountId: number } => ({
  runId, name: `${ticker} ${runId}`, ticker, strategyKey, status: 'active', level: 'manual', createdAt: T('2026-12-01T15:00:00Z'), accountId: 1, ...over,
})

const SYNC_SYMBOLS = {
  SOXL: { ticker: 'SOXL', orderExchange: '0066', priceExchange: 'AX' },
  TQQQ: { ticker: 'TQQQ', orderExchange: '0537', priceExchange: 'OQ' },
}

/** `syncAccount` over the fake platform and the in-memory repositories; `sync` runs one at the given instant. */
export function syncSetup(runs: (AccountRun & { accountId: number })[]) {
  const broker = makeFakeBroker({ symbols: SYNC_SYMBOLS })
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
  let now = 0
  const deps = {
    repos: { runBrokerRepo, brokerOrderRepo, brokerFillRepo, pendingRepo: pending.pendingRepo, vrPendingRepo: pending.vrPendingRepo, ibPendingRepo: pending.ibPendingRepo },
    log: (l: string) => logs.push(l), now: () => now,
  }
  const sync = (at: number, reason: 'sweep' | 'startup' = 'sweep') => {
    now = at
    return syncAccount(deps, { id: 1, platform: 'meritz' }, session, reason).then(({ from: _from, ...rest }) => rest)
  }
  const executionReads = () => broker.calls.filter((c) => c.startsWith('executions:')).length
  return { broker, session, brokerOrderRepo, brokerFillRepo, pending, logs, sync, executionReads, runBrokerRepo }
}
