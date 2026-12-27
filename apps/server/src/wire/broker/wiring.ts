import { defaultRegistry, type Registry, type WebSocketCtor } from '@st/brokers'
import type { LangSource } from '@st/telegram/i18n'
import type { IntakeDeps } from '../../domain/broker/intake'
import { makeRunBrokerCreate, type RunBrokerCreate } from '../../domain/broker/run-broker'
import type { BrokerAccountRepo, BrokerReadRepo, BrokerSymbolRepo, RunBrokerRepo } from '../../domain/broker/repo-types'
import type { BrokerSweepReason, DayDeps } from '../../pipeline/day'
import { panelDayOf } from '../../domain/broker/account-read'
import { kindOf } from '../../domain/broker/error-kind'
import type { EnvConfig } from '../deps'
import { makeBrokerAccounts, type BrokerAccounts } from './accounts'
import { makeLiveConnections, type LiveConnections } from './live'
import { makeBrokerNotices } from './notices'
import { makeBrokerPanel, type BrokerPanel, type PanelRepos } from './panel'
import { makeBrokerRouteActions } from './route-actions'
import { makeSecretBox } from './secret-box'
import { makeBrokerSweeps, type BrokerSweeps } from './sweeps'

/** What the wiring reads: the broker tables, the three pending repositories the intake writes, the notices and the run repositories the panel asks. */
export type BrokerWiringRepos = IntakeDeps['repos'] & Pick<PanelRepos, 'runRepo' | 'vrRunRepo' | 'ibRunRepo'> & {
  brokerAccountRepo: BrokerAccountRepo
  brokerSymbolRepo: BrokerSymbolRepo
  brokerReadRepo: BrokerReadRepo
  notificationRepo: { insert(n: { runId: number | null; chatId: string; text: string }): Promise<unknown> }
}

export interface BrokerWiringDeps {
  repos: BrokerWiringRepos
  /** Read for the key and the bot only; never logged. */
  env: Pick<EnvConfig, 'brokerSecretKey' | 'telegram'>
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource
  registry?: Registry
  fetch?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** Production: `globalThis.WebSocket`. */
  WebSocket?: WebSocketCtor
}

export interface BrokerWiring {
  accounts: BrokerAccounts
  /** Undefined without a secret key: an account run cannot be created. */
  runCreate: RunBrokerCreate | undefined
  /** The close sweeps' hook for `DayDeps.broker`; undefined without a secret key. */
  jobs: DayDeps['broker']
  /** The Telegram `bk:` answers. */
  onBrokerAction(chatId: string, data: string): Promise<void>
  panel: BrokerPanel
  /**
   * Runs the start-up sweep and opens the live connections without waiting for either; without a secret key it says instead that the fills of
   * the account runs do not arrive. It never rejects.
   */
  start(): void
  /** Closes the live connections, waits for a sweep that is running, then closes every account session; never rejects. */
  stop(): Promise<void>
}

/** The runs on an account that are not closed, as the removal's refusal names them. */
export const runsUsingOf = (repo: Pick<RunBrokerRepo, 'runsOnAccount'>) => async (accountId: number): Promise<{ id: number; name: string }[]> =>
  (await repo.runsOnAccount(accountId)).filter((r) => r.status !== 'closed').map((r) => ({ id: r.runId, name: r.name }))

/** The runtime's `WebSocket`, for production. Bun's constructor has the shape of `WebSocketLike`; only its handler types are stricter (`Event`, not `unknown`). */
export const runtimeWebSocket = (): WebSocketCtor => globalThis.WebSocket as unknown as WebSocketCtor

export function makeBrokerWiring(deps: BrokerWiringDeps): BrokerWiring {
  const { repos } = deps
  const registry = deps.registry ?? defaultRegistry()
  const log = deps.log ?? ((l) => console.log(`[broker] ${l}`))
  const allowedChatIds = deps.env.telegram?.allowedChatIds ?? []
  const accounts = makeBrokerAccounts({
    repo: repos.brokerAccountRepo, registry,
    box: deps.env.brokerSecretKey ? makeSecretBox(deps.env.brokerSecretKey) : null,
    fetch: deps.fetch ?? fetch, now: deps.now ?? Date.now, sleep: deps.sleep ?? Bun.sleep, log,
    runsUsing: runsUsingOf(repos.runBrokerRepo),
    hasRecords: (id) => repos.runBrokerRepo.accountHasRecords(id),
    sessionDropped: (id) => { void live?.reopen(id) },
    ...(deps.WebSocket ? { WebSocket: deps.WebSocket } : {}),
  })
  const runCreate = accounts.sessions
    ? makeRunBrokerCreate({ accountRepo: repos.brokerAccountRepo, symbolRepo: repos.brokerSymbolRepo, sessions: accounts.sessions, registry, log })
    : undefined

  const notices = makeBrokerNotices({ repos, allowedChatIds, send: deps.send, lang: deps.lang })
  const sweeps: BrokerSweeps | null = accounts.sessions
    ? makeBrokerSweeps({ repos, sessions: accounts.sessions, notices, now: deps.now ?? Date.now, log })
    : null
  const live: LiveConnections | null = accounts.sessions && sweeps
    ? makeLiveConnections({
      accounts: async () => (await Promise.all((await repos.runBrokerRepo.liveAccountIds()).map((id) => repos.brokerAccountRepo.get(id)))).filter((a) => a !== null),
      sessions: accounts.sessions, refresh: (id) => sweeps.refresh(id), sleep: deps.sleep ?? Bun.sleep, log,
    })
    : null
  const panel = makeBrokerPanel({
    repos, intake: { repos, log }, notices, liveState: (id) => live?.state(id) ?? 'off', panelDay: () => panelDayOf((deps.now ?? Date.now)()),
    ...(live ? { ensureLive: (id: number) => live.ensure(id) } : {}),
  })
  /** A sweep ends by opening the streams of the accounts that runs name and closing the others. */
  const sweep = async (reason: BrokerSweepReason): Promise<string> => {
    try {
      return await sweeps!.sweep(reason)
    } finally {
      await live?.refreshAccounts()
    }
  }

  /** Without a secret key no account is read: says so when a run that is not closed names one. */
  const tellAccountsOff = async (): Promise<void> => {
    try {
      const ids = await repos.runBrokerRepo.liveAccountIds()
      const runs = (await Promise.all(ids.map((id) => repos.runBrokerRepo.runsOnAccount(id)))).flat().filter((r) => r.status !== 'closed')
      if (runs.length === 0) return
      await notices.readNotice({ kind: 'key-missing', runs: runs.map((r) => ({ id: r.runId, ticker: r.ticker })).sort((a, b) => a.id - b.id) })
    } catch (e) {
      log(`broker-off notice failed: ${kindOf(e)}`)
    }
  }
  let toldOff: Promise<void> = Promise.resolve()

  return {
    accounts, runCreate, panel,
    jobs: sweeps ? { sweep } : undefined,
    onBrokerAction: makeBrokerRouteActions({ panel, allowedChatIds, send: deps.send, lang: deps.lang, log }).onBrokerAction,
    start() {
      if (!sweeps) {
        toldOff = tellAccountsOff()
        return
      }
      const swept = sweep('startup')
      void live?.refreshAccounts()
      void swept.then((summary) => log(`start-up sweep: ${summary}`), (e) => log(`start-up sweep failed: ${e instanceof Error ? e.name : 'error'}`))
    },
    async stop() {
      try {
        sweeps?.quiet()
        await toldOff
        await live?.stop()
        await sweeps?.idle()
        await accounts.sessions?.closeAll()
      } catch (e) {
        log(`stop failed: ${e instanceof Error ? e.name : 'error'}`)
      }
    },
  }
}
