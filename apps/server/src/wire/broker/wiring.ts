import { defaultRegistry, type Registry, type WebSocketCtor } from '@st/brokers'
import type { LangSource } from '@st/telegram/i18n'
import type { IntakeDeps } from '../../domain/broker/intake'
import { makeRunBrokerCreate, type RunBrokerCreate } from '../../domain/broker/run-broker'
import type { BrokerAccountRepo, BrokerSymbolRepo, RunBrokerRepo } from '../../domain/broker/repo-types'
import type { DayDeps } from '../../pipeline/day'
import { todayEt } from '../../domain/ny-time'
import type { EnvConfig } from '../deps'
import { makeBrokerAccounts, type BrokerAccounts } from './accounts'
import { makeBrokerNotices } from './notices'
import { makeBrokerPanel, type BrokerPanel, type PanelRepos } from './panel'
import { makeBrokerRouteActions } from './route-actions'
import { makeSecretBox } from './secret-box'
import { makeBrokerSweeps, type BrokerSweeps } from './sweeps'

/** What the wiring reads: the broker tables, the three pending repositories the intake writes, the notices and the run repositories the panel asks. */
export type BrokerWiringRepos = IntakeDeps['repos'] & Pick<PanelRepos, 'runRepo' | 'vrRunRepo' | 'ibRunRepo'> & {
  brokerAccountRepo: BrokerAccountRepo
  brokerSymbolRepo: BrokerSymbolRepo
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
  /** Runs the start-up sweep without waiting for it; it never rejects. */
  start(): void
  /** Waits for a sweep that is running, then closes every account session; never rejects. */
  stop(): Promise<void>
}

/** The runs on an account that are not closed, as the removal's refusal names them. */
export const runsUsingOf = (repo: Pick<RunBrokerRepo, 'runsOnAccount'>) => async (accountId: number): Promise<{ id: number; name: string }[]> =>
  (await repo.runsOnAccount(accountId)).filter((r) => r.status !== 'closed').map((r) => ({ id: r.runId, name: r.name }))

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
    ...(deps.WebSocket ? { WebSocket: deps.WebSocket } : {}),
  })
  const runCreate = accounts.sessions
    ? makeRunBrokerCreate({ accountRepo: repos.brokerAccountRepo, symbolRepo: repos.brokerSymbolRepo, sessions: accounts.sessions, registry })
    : undefined

  const notices = makeBrokerNotices({ repos, allowedChatIds, send: deps.send, lang: deps.lang })
  // The live connection comes with a later task: until then the panel shows it as off.
  const panel = makeBrokerPanel({
    repos, intake: { repos, log }, notices, liveState: () => 'off', today: () => todayEt(),
  })
  const sweeps: BrokerSweeps | null = accounts.sessions
    ? makeBrokerSweeps({ repos, sessions: accounts.sessions, notices, now: deps.now ?? Date.now, log })
    : null

  return {
    accounts, runCreate, panel,
    jobs: sweeps ? { sweep: (reason) => sweeps.sweep(reason) } : undefined,
    onBrokerAction: makeBrokerRouteActions({ panel, allowedChatIds, send: deps.send, lang: deps.lang, log }).onBrokerAction,
    start() {
      if (!sweeps) return
      void sweeps.sweep('startup').then((summary) => log(`start-up sweep: ${summary}`), (e) => log(`start-up sweep failed: ${e instanceof Error ? e.name : 'error'}`))
    },
    async stop() {
      try {
        await sweeps?.idle()
        await accounts.sessions?.closeAll()
      } catch (e) {
        log(`stop failed: ${e instanceof Error ? e.name : 'error'}`)
      }
    },
  }
}
