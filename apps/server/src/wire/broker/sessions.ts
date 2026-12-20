import type { PlatformSession, Registry } from '@st/brokers'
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

export interface BrokerSessions { session(account: BrokerAccountRow): Promise<PlatformSession>; drop(accountId: number): void }

/** One platform session for each account, cached until `drop`. A failed open is not cached. */
export function makeBrokerSessions(deps: {
  repo: BrokerAccountRepo; registry: Registry; box: SecretBox
  fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; log: (line: string) => void
}): BrokerSessions {
  const cache = new Map<number, Promise<PlatformSession>>()

  const open = async (account: BrokerAccountRow): Promise<PlatformSession> => {
    const platform = deps.registry.get(account.platform)
    if (!platform?.open) throw new Error(`platform ${account.platform} has no orders half`)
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
    })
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
    drop(accountId) {
      cache.delete(accountId)
    },
  }
}
