import type { PlatformSession, Registry, WebSocketCtor } from '@st/brokers'
import type { BrokerAccountRepo, BrokerAccountRow } from '../../domain/broker/repo-types'
import { openAccount } from './accounts-seal'
import type { SecretBox } from './secret-box'
import { makeTokenStore } from './token-store'

export class SecretsUnreadable extends Error {
  constructor() {
    super('account secrets unreadable')
    this.name = 'SecretsUnreadable'
  }
}

export interface BrokerSessions {
  session(account: BrokerAccountRow): Promise<PlatformSession>
  /** Forgets the account's session and closes it; a session that never opened, or one that fails to close, is only logged. */
  drop(accountId: number): Promise<void>
  /** `drop` for every account that has a session. */
  closeAll(): Promise<void>
}

/** One platform session for each account, opened from its stored row and cached until `drop`. A failed open is not cached. `WebSocket` reaches every platform's deps when given. */
export function makeBrokerSessions(deps: {
  repo: BrokerAccountRepo; registry: Registry; box: SecretBox
  fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; log: (line: string) => void; WebSocket?: WebSocketCtor
}): BrokerSessions {
  const cache = new Map<number, Promise<PlatformSession>>()

  const open = async (asked: BrokerAccountRow): Promise<PlatformSession> => {
    const platform = deps.registry.get(asked.platform)
    if (!platform?.open) throw new Error(`platform ${asked.platform} has no orders half`)
    // The caller's row may be from before an edit. Read here, an edit either comes first or its `drop` takes this session.
    const account = await deps.repo.get(asked.id)
    if (account === null) throw new Error('account is gone')
    let secrets
    try {
      secrets = await openAccount(deps.box, account)
    } catch {
      throw new SecretsUnreadable()
    }
    return platform.open(secrets, {
      fetch: deps.fetch, now: deps.now, sleep: deps.sleep,
      tokenStore: makeTokenStore({ repo: deps.repo, box: deps.box, accountId: account.id, log: (l) => deps.log(`account ${account.id}: ${l}`) }),
      log: (l) => deps.log(`account ${account.id}: ${l}`),
      ...(deps.WebSocket ? { WebSocket: deps.WebSocket } : {}),
    })
  }

  const drop = async (accountId: number): Promise<void> => {
    const held = cache.get(accountId)
    cache.delete(accountId)
    if (!held) return
    let session: PlatformSession
    try {
      session = await held
    } catch {
      return
    }
    try {
      await session.close()
    } catch (e) {
      deps.log(`account ${accountId}: close failed: ${e instanceof Error ? e.name : 'error'}`)
    }
  }

  return {
    session(account) {
      const held = cache.get(account.id)
      if (held) return held
      const opening = open(account)
      cache.set(account.id, opening)
      opening.catch(() => { if (cache.get(account.id) === opening) cache.delete(account.id) })
      return opening
    },
    drop,
    closeAll: async () => { await Promise.all([...cache.keys()].map(drop)) },
  }
}
