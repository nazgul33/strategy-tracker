import type { ISODate } from '@st/core'
import type { RunRef } from '@st/telegram/broker'
import { sessionDayOf } from '../../domain/broker/account-read'
import { kindOf } from '../../domain/broker/error-kind'
import { afterFailure, afterSuccess, catchUpFrom, failureOf, gapBefore, stateSince } from '../../domain/broker/read-outage'
import type { AccountReadState, BrokerAccountRepo, BrokerAccountRow, BrokerReadRepo, RunBrokerRepo } from '../../domain/broker/repo-types'
import type { BrokerSweepReason } from '../../pipeline/day'
import type { BrokerNotices } from './notices'

export interface ReadWatchRepos {
  brokerReadRepo: BrokerReadRepo
  brokerAccountRepo: Pick<BrokerAccountRepo, 'get'>
  runBrokerRepo: Pick<RunBrokerRepo, 'runsOnAccount'>
}

interface Known { state: AccountReadState; runs: RunRef[]; runsSince: number }

/**
 * Keeps how the reads of each account go and tells the owner what follows from each. `read` is given the day to catch up from. Keeping the
 * state never stops a read: an error while loading or storing it is logged by its kind. The caller runs one call at a time for an account.
 */
export function makeReadWatch(deps: { repos: ReadWatchRepos; notices: Pick<BrokerNotices, 'readNotice'>; log: (line: string) => void }) {
  const { repos, notices } = deps
  let quiet = false

  /** Null when nothing is to be kept or told: the account has no run that is not closed, or the state could not be loaded. */
  async function load(accountId: number): Promise<Known | null> {
    try {
      const open = (await repos.runBrokerRepo.runsOnAccount(accountId)).filter((r) => r.status !== 'closed')
      if (open.length === 0) return null
      const runsSince = Math.min(...open.map((r) => r.createdAt))
      const state = stateSince(await repos.brokerReadRepo.get(accountId), runsSince)
      return { state, runsSince, runs: open.map((r) => ({ id: r.runId, ticker: r.ticker })).sort((a, b) => a.id - b.id) }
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

  async function failed(account: BrokerAccountRow, known: Known, error: unknown, reason: BrokerSweepReason, nowMs: number): Promise<void> {
    if (quiet) return
    // A read that ran while the account was edited or removed says nothing about the account as it is now.
    const current = await repos.brokerAccountRepo.get(account.id).catch(() => account)
    if (quiet || current === null) return
    if (current.secretsEnc !== account.secretsEnc || JSON.stringify(current.settings) !== JSON.stringify(account.settings)) return
    const failure = failureOf(error)
    const { state, tell } = afterFailure(known.state, { failure, reason, nowMs })
    if (state === known.state) return
    const told = tell !== null && await notices.readNotice({ kind: 'failing', account, runs: known.runs, failure, since: state.lastReadAt, still: tell === 'again' })
    await store(account.id, told ? { ...state, toldAt: nowMs, toldFailure: failure } : state)
  }

  /** A message that did not reach the owner leaves what it came from in the state, so that the next good read sends it again. */
  async function succeeded(account: BrokerAccountRow, known: Known, from: ISODate, nowMs: number): Promise<void> {
    const { state, recovered } = afterSuccess(known.state, nowMs)
    const { lastReadAt, toldAt, toldFailure } = known.state
    const gap = gapBefore(known.state, known.runsSince, from)
    let next = state
    if (recovered && !(await notices.readNotice({ kind: 'again', account, from }))) next = { ...next, toldAt, toldFailure }
    if (gap !== null && !(await notices.readNotice({ kind: 'gap', account, runs: known.runs, ...gap }))) {
      next = { ...next, lastReadAt, ...(lastReadAt === null ? { failedAt: known.state.failedAt } : {}) }
    }
    await store(account.id, next)
  }

  return {
    async watched<T extends { from: ISODate }>(
      account: BrokerAccountRow, reason: BrokerSweepReason, nowMs: number, read: (lastRead: ISODate | null) => Promise<T>,
    ): Promise<T> {
      const known = await load(account.id)
      let result: T
      try {
        result = await read(known === null ? null : sessionDayOf(catchUpFrom(known.state, known.runsSince)))
      } catch (e) {
        if (known !== null) await failed(account, known, e, reason, nowMs)
        throw e
      }
      if (known !== null) await succeeded(account, known, result.from, nowMs)
      return result
    },
    /** The server is stopping: from now on a failed read is neither counted nor told. */
    quiet(): void { quiet = true },
  }
}
