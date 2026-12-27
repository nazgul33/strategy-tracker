import type { ISODate } from '@st/core'
import { sessionDayOf } from '../../domain/broker/account-read'
import { kindOf } from '../../domain/broker/error-kind'
import { NO_READS, stateSince } from '../../domain/broker/read-outage'
import type { AccountReadState, BrokerReadRepo, RunBrokerRepo } from '../../domain/broker/repo-types'

export interface ReadWatchRepos {
  brokerReadRepo: BrokerReadRepo
  runBrokerRepo: Pick<RunBrokerRepo, 'runsOnAccount'>
}

/**
 * Keeps how the reads of each account go. `read` is given the day of the last good read. Keeping the state never stops a read: an error while
 * loading or storing it is logged by its kind. The caller runs one call at a time for an account.
 */
export function makeReadWatch(deps: { repos: ReadWatchRepos; log: (line: string) => void }) {
  const { repos } = deps

  /** Null when nothing is to be kept: the account has no run that is not closed, or the state could not be loaded. */
  async function load(accountId: number): Promise<AccountReadState | null> {
    try {
      const runs = (await repos.runBrokerRepo.runsOnAccount(accountId)).filter((r) => r.status !== 'closed')
      if (runs.length === 0) return null
      return stateSince(await repos.brokerReadRepo.get(accountId), Math.min(...runs.map((r) => r.createdAt)))
    } catch (e) {
      deps.log(`account ${accountId}: read state not loaded: ${kindOf(e)}`)
      return null
    }
  }

  async function store(accountId: number, state: AccountReadState): Promise<void> {
    try {
      await repos.brokerReadRepo.put(accountId, state)
    } catch (e) {
      deps.log(`account ${accountId}: read state not stored: ${kindOf(e)}`)
    }
  }

  return async function watched<T>(accountId: number, nowMs: number, read: (lastRead: ISODate | null) => Promise<T>): Promise<T> {
    const state = await load(accountId)
    const result = await read(state?.lastReadAt != null ? sessionDayOf(state.lastReadAt) : null)
    if (state !== null) await store(accountId, { ...NO_READS, lastReadAt: nowMs })
    return result
  }
}
