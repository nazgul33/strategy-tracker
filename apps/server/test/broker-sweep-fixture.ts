import { fakePlatform, makeFakeBroker, type FakeBroker } from '@st/brokers/fake'
import type { PlatformDeps, PlatformSession, WebSocketCtor } from '@st/brokers'
import type { BrokerAccountRow, AccountRun } from '../src/domain/broker/repo-types'
import type { IntakeDeps } from '../src/domain/broker/intake'
import { makeBrokerNotices } from '../src/wire/broker/notices'
import { makeBrokerPanel } from '../src/wire/broker/panel'
import { makeBrokerRouteActions } from '../src/wire/broker/route-actions'
import type { BrokerSessions } from '../src/wire/broker/sessions'
import { makeBrokerSweeps } from '../src/wire/broker/sweeps'
import { makeBrokerReadFake, makeBrokerRepoFake } from './broker-fakes'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo, T } from './broker-domain-fakes'

export const SWEEP = T('2026-12-18T21:20:00Z') // 16:20 New York
export const SYMBOLS = {
  SOXL: { ticker: 'SOXL', orderExchange: '0066', priceExchange: 'AX' },
  TQQQ: { ticker: 'TQQQ', orderExchange: '0537', priceExchange: 'OQ' },
}
export const CHAT = '100'

export const run = (runId: number, ticker: string, strategyKey: string, over: Partial<AccountRun> = {}, accountId = 1): AccountRun & { accountId: number } => ({
  runId, name: ticker === 'TQQQ' ? `TQQQ ${runId === 1 ? 'A' : 'B'}` : `${ticker} VR`, ticker, strategyKey, status: 'active', level: 'manual',
  createdAt: T('2026-12-01T15:00:00Z'), accountId, ...over,
})

export const soxl = { orderNo: '1741315', orderDate: '2026-12-18', ticker: 'SOXL', side: 'buy' as const, type: 'loc' as const, price: 200_000n, shares: 3, placedAt: '2026-12-18 23:40:05' }
export const tqqq = { orderNo: '1741400', orderDate: '2026-12-18', ticker: 'TQQQ', side: 'sell' as const, type: 'limit' as const, price: 600_000n, shares: 10, placedAt: '2026-12-18 23:40:05' }
export const SOXL_FILL = [{ execNo: '1', shares: 3, price: 199_800n, filledAt: '2026-12-19 06:00:00' }]
export const TQQQ_FILLS = [
  { execNo: '1', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:00' },
  { execNo: '2', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:01' },
  { execNo: '3', shares: 4, price: 600_500n, filledAt: '2026-12-19 06:00:02' },
]

export interface Sent { chatId: string; text: string; extra?: Record<string, unknown> }

/** In-memory wiring of the sweeps, notices, panel and route actions over the fake platform, one fake broker per account. */
export async function sweepSetup(runs: (AccountRun & { accountId: number })[], opts: { accounts?: number; allowed?: string[]; webSocket?: boolean } = {}) {
  const brokers = new Map<number, FakeBroker>()
  const sessions = new Map<number, PlatformSession>()
  const accountRepo = makeBrokerRepoFake()
  const pdeps: PlatformDeps = {
    fetch: (() => { throw new Error('no network') }) as unknown as typeof fetch, now: () => 1_000, sleep: async () => {}, log: () => {},
    tokenStore: { get: async () => ({ token: 'tok-secret', expiresAt: 9e12 }), put: async () => {}, clear: async () => {} },
    // The fake platform opens a stream whenever a constructor is given; it never calls the constructor.
    ...(opts.webSocket ? { WebSocket: class {} as unknown as WebSocketCtor } : {}),
  }
  const opened: number[] = []
  const rows = new Map<number, BrokerAccountRow>()
  {
    for (let i = 1; i <= (opts.accounts ?? 1); i++) {
      const id = await accountRepo.insert({ nickname: i === 1 ? 'Main US' : `Other ${i}`, platform: 'meritz', accountLast4: '7801', secretsEnc: 'sealed', settings: { fields: {}, secretKeys: [] } })
      const broker = makeFakeBroker({ symbols: SYMBOLS })
      brokers.set(id, broker)
      sessions.set(id, fakePlatform(broker).open!({ accountNumber: '1234567801', credentials: {} }, pdeps))
      rows.set(id, (await accountRepo.get(id))!)
    }
  }
  const runBrokerRepo = fakeRunBrokerRepo(runs)
  const brokerOrderRepo = fakeBrokerOrderRepo()
  const brokerFillRepo = fakeBrokerFillRepo()
  const pending = fakePendingRepos()
  const logs: string[] = []
  const sent: Sent[] = []
  const notes: { runId: number | null; chatId: string; text: string }[] = []
  const intake: IntakeDeps = {
    repos: { runBrokerRepo, brokerOrderRepo, brokerFillRepo, pendingRepo: pending.pendingRepo, vrPendingRepo: pending.vrPendingRepo, ibPendingRepo: pending.ibPendingRepo },
    log: (l) => logs.push(l),
  }
  const allowed = opts.allowed ?? [CHAT]
  /** While `down` every send throws, as when Telegram cannot be reached; `sent` holds only what arrived. */
  const telegram = { down: false }
  const send = async (chatId: string, text: string, extra?: Record<string, unknown>) => {
    if (telegram.down) throw new Error('telegram unreachable')
    sent.push({ chatId, text, ...(extra ? { extra } : {}) })
  }
  const notificationRepo = { insert: async (n: { runId: number | null; chatId: string; text: string }) => { notes.push(n) } }
  const notices = makeBrokerNotices({
    repos: { notificationRepo, brokerOrderRepo, brokerFillRepo, runBrokerRepo, brokerAccountRepo: accountRepo },
    allowedChatIds: allowed, send, lang: () => 'en',
  })
  const brokerSessions: BrokerSessions = {
    async session(account) {
      opened.push(account.id)
      return sessions.get(account.id)!
    },
    drop: async () => {}, closeAll: async () => {},
  }
  let now = SWEEP
  const readRepo = makeBrokerReadFake()
  /** New sweeps over the same rows, as after a restart of the server. */
  const restart = () => makeBrokerSweeps({
    repos: { ...intake.repos, brokerAccountRepo: accountRepo, brokerReadRepo: readRepo }, sessions: brokerSessions, notices, now: () => now, log: (l) => logs.push(l),
  })
  const sweeps = restart()
  const mpopRuns = new Set<number>([9])
  const panel = makeBrokerPanel({
    repos: {
      runBrokerRepo, brokerAccountRepo: accountRepo, brokerOrderRepo, brokerFillRepo,
      runRepo: { get: async (id: number) => (mpopRuns.has(id) ? { id } : null) }, vrRunRepo: { get: async () => null }, ibRunRepo: { get: async () => null },
    },
    intake, notices, liveState: () => 'off', panelDay: () => '2026-12-18',
  })
  const actions = makeBrokerRouteActions({ panel, allowedChatIds: allowed, send, lang: () => 'en', log: (l) => logs.push(l) })
  const calls = (name: string, id = 1) => brokers.get(id)!.calls.filter((c) => c === name || c.startsWith(name + ':')).length
  return {
    brokers, sessions, accountRepo, runBrokerRepo, brokerOrderRepo, brokerFillRepo, pending, logs, sent, notes, notices, sweeps, readRepo, restart, telegram, panel, actions, calls, opened, rows, brokerSessions,
    broker: (id = 1) => brokers.get(id)!, at: (ms: number) => { now = ms },
  }
}
