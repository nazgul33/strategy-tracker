import { defaultRegistry, type Registry, type WebSocketCtor } from '@st/brokers'
import type { LangSource } from '@st/telegram/i18n'
import { makeRunBrokerCreate, type RunBrokerCreate } from '../../domain/broker/run-broker'
import type { BrokerAccountRepo, BrokerSymbolRepo, RunBrokerRepo } from '../../domain/broker/repo-types'
import type { EnvConfig } from '../deps'
import { makeBrokerAccounts, type BrokerAccounts } from './accounts'
import { makeSecretBox } from './secret-box'

/** What the wiring reads; later tasks widen it. */
export interface BrokerWiringRepos {
  brokerAccountRepo: BrokerAccountRepo
  brokerSymbolRepo: BrokerSymbolRepo
  runBrokerRepo: RunBrokerRepo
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
}

/** The runs on an account that are not closed, as the removal's refusal names them. */
export const runsUsingOf = (repo: Pick<RunBrokerRepo, 'runsOnAccount'>) => async (accountId: number): Promise<{ id: number; name: string }[]> =>
  (await repo.runsOnAccount(accountId)).filter((r) => r.status !== 'closed').map((r) => ({ id: r.runId, name: r.name }))

export function makeBrokerWiring(deps: BrokerWiringDeps): BrokerWiring {
  const { repos } = deps
  const registry = deps.registry ?? defaultRegistry()
  const accounts = makeBrokerAccounts({
    repo: repos.brokerAccountRepo, registry,
    box: deps.env.brokerSecretKey ? makeSecretBox(deps.env.brokerSecretKey) : null,
    fetch: deps.fetch ?? fetch, now: deps.now ?? Date.now, sleep: deps.sleep ?? Bun.sleep,
    log: deps.log ?? ((l) => console.log(`[broker] ${l}`)),
    runsUsing: runsUsingOf(repos.runBrokerRepo),
    hasRecords: (id) => repos.runBrokerRepo.accountHasRecords(id),
    ...(deps.WebSocket ? { WebSocket: deps.WebSocket } : {}),
  })
  const runCreate = accounts.sessions
    ? makeRunBrokerCreate({ accountRepo: repos.brokerAccountRepo, symbolRepo: repos.brokerSymbolRepo, sessions: accounts.sessions, registry })
    : undefined
  return { accounts, runCreate }
}
