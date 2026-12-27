import type { IntakeDeps } from '../../domain/broker/intake'
import { kindOf } from '../../domain/broker/error-kind'
import { syncAccount, type SyncResult } from '../../domain/broker/sync'
import type { BrokerAccountRepo, BrokerAccountRow, BrokerReadRepo } from '../../domain/broker/repo-types'
import type { BrokerSweepReason } from '../../pipeline/day'
import type { BrokerNotices } from './notices'
import { makeReadWatch } from './read-watch'
import type { BrokerSessions } from './sessions'

export type SweepRepos = IntakeDeps['repos'] & { brokerAccountRepo: Pick<BrokerAccountRepo, 'get'>; brokerReadRepo: BrokerReadRepo }

export interface BrokerSweeps {
  /** One sweep of every account a run which is not closed names; callers that come while one runs share it. Never rejects once started. */
  sweep(reason: BrokerSweepReason): Promise<string>
  /** One sync of one account, with its lines; never rejects (a failure is logged by its kind). */
  refresh(accountId: number): Promise<void>
  /** The server is stopping: from now on a failed read is only logged. */
  quiet(): void
  /** Resolves when no sweep and no account sync is running: shutdown waits for it. */
  idle(): Promise<void>
}

const noop = (): void => {}

export function makeBrokerSweeps(deps: {
  repos: SweepRepos; sessions: BrokerSessions; notices: BrokerNotices; now: () => number; log: (line: string) => void
}): BrokerSweeps {
  const { repos, notices } = deps
  const tails = new Map<number, Promise<void>>()
  const watch = makeReadWatch({ repos, notices, log: deps.log })
  let inflight: Promise<string> | null = null
  /** The refreshes that are running, from their first line: `idle` waits for them even before they join their account's chain. */
  const refreshing = new Set<Promise<void>>()

  /** Runs `fn` after every earlier call for the account has settled: no two syncs of one account overlap, whoever asks. */
  function chained<T>(accountId: number, fn: () => Promise<T>): Promise<T> {
    const run = (tails.get(accountId) ?? Promise.resolve()).then(fn)
    const tail = run.then(noop, noop)
    tails.set(accountId, tail)
    void tail.then(() => { if (tails.get(accountId) === tail) tails.delete(accountId) })
    return run
  }

  /** The row is read at the account's turn, so that a read which waited behind an edit opens its session with the new credentials. */
  const sync = (accountId: number, reason: BrokerSweepReason): Promise<{ account: BrokerAccountRow; result: SyncResult } | null> => chained(accountId, async () => {
    const account = await repos.brokerAccountRepo.get(accountId)
    if (account === null) return null
    const nowMs = deps.now()
    const result = await watch.watched(account, reason, nowMs, async (lastRead) => {
      const session = await deps.sessions.session(account)
      return syncAccount({ repos, log: deps.log, now: () => nowMs }, account, session, reason === 'startup' ? 'startup' : 'sweep', lastRead)
    })
    return { account, result }
  })

  /** Syncs one account and sends what it found: one line per run with new rows, one question per ask. A throw is logged by its kind. */
  async function work(accountId: number, reason: BrokerSweepReason): Promise<{ final: number; rows: number; asks: number }> {
    const total = { final: 0, rows: 0, asks: 0 }
    try {
      const synced = await sync(accountId, reason)
      if (synced === null) return total
      const { account, result } = synced
      total.final = result.final
      total.rows = result.waiting.reduce((n, w) => n + w.n, 0)
      total.asks = result.asks.length
      for (const w of result.waiting) await notices.fillsWaiting({ ...w, platform: account.platform })
      for (const a of result.asks) await notices.askRoute(a.orderId)
      for (const l of result.late) await notices.lateFill({ ...l, platform: account.platform })
    } catch (e) {
      deps.log(`account ${accountId}: sweep failed: ${kindOf(e)}`)
    }
    return total
  }

  async function sweepAll(reason: BrokerSweepReason): Promise<string> {
    let ids: number[]
    try {
      ids = await repos.runBrokerRepo.liveAccountIds()
    } catch (e) {
      deps.log(`sweep failed: ${kindOf(e)}`)
      return 'failed'
    }
    const sum = { final: 0, rows: 0, asks: 0 }
    for (const id of ids) {
      const one = await work(id, reason)
      sum.final += one.final
      sum.rows += one.rows
      sum.asks += one.asks
    }
    return `${ids.length} accounts, ${sum.final} orders final, ${sum.rows} fills waiting, ${sum.asks} asks`
  }

  return {
    sweep(reason) {
      if (inflight !== null) return inflight
      const mine = sweepAll(reason).finally(() => { if (inflight === mine) inflight = null })
      inflight = mine
      return mine
    },
    async refresh(accountId) {
      const mine = work(accountId, 'notice').then(noop)
      refreshing.add(mine)
      try {
        await mine
      } finally {
        refreshing.delete(mine)
      }
    },
    quiet: () => watch.quiet(),
    async idle() {
      for (;;) {
        const busy = [...(inflight === null ? [] : [inflight.catch(noop)]), ...refreshing, ...tails.values()]
        if (busy.length === 0) return
        await Promise.all(busy)
      }
    },
  }
}
