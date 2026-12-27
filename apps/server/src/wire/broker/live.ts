import type { NoticeStream, PlatformSession } from '@st/brokers'
import type { BrokerAccountRow } from '../../domain/broker/repo-types'
import type { BrokerSessions } from './sessions'

export interface LiveConnections {
  /** Opens a stream for every live account that has none and closes the stream of every other; never rejects. */
  refreshAccounts(): Promise<void>
  /** Opens the account's stream when the account is live and has none; never rejects. */
  ensure(accountId: number): Promise<void>
  /**
   * For an account whose session was dropped: at once its state is `down` and its stream is closed, then a new one opens when the account
   * is still live (the first `up` asks for one read); an account that is not live has no entry. Never rejects.
   */
  reopen(accountId: number): Promise<void>
  /** `off`: no stream (no `WebSocket`, a platform without one, or an account that is not live). */
  state(accountId: number): 'up' | 'down' | 'off'
  /** Closes every stream; later notices do nothing. Never rejects. */
  stop(): Promise<void>
}

interface Entry {
  session: PlatformSession | null
  stream: NoticeStream | null
  status: 'up' | 'down' | 'off'
  /** Set by a `down` event: the next `up` is a reconnect. */
  wasDown: boolean
  /** A refresh is waiting out its window. */
  waiting: boolean
}

const DEBOUNCE_MS = 3_000

const noop = (): void => {}
const kindOf = (e: unknown): string => (e instanceof Error ? e.name : 'error')

/**
 * One notice stream per account that a run names. A notice or a reconnect only asks for a read of the account (`refresh`, once per
 * window); nothing the stream carries is stored, placed or trusted.
 */
export function makeLiveConnections(deps: {
  accounts: () => Promise<BrokerAccountRow[]>
  sessions: BrokerSessions
  refresh: (accountId: number) => Promise<void>
  sleep: (ms: number) => Promise<void>
  log: (l: string) => void
  debounceMs?: number
}): LiveConnections {
  const entries = new Map<number, Entry>()
  /** Counts the `reopen` calls of each account: a row read before the latest one is not used. */
  const epochs = new Map<number, number>()
  /** Reopened accounts that have had no `up` since: it asks for a read, as a reconnect does. */
  const owed = new Set<number>()
  const windowMs = deps.debounceMs ?? DEBOUNCE_MS
  let stopped = false
  let tail: Promise<unknown> = Promise.resolve()

  /** Opens and closes run one after the other, so two callers never open one account twice. */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn)
    tail = run.then(noop, noop)
    return run
  }

  async function read(entry: Entry, accountId: number): Promise<void> {
    entry.waiting = true
    try {
      await deps.sleep(windowMs)
    } catch { /* a failing sleep only shortens the window */ }
    entry.waiting = false
    if (stopped || entries.get(accountId) !== entry) return
    try {
      await deps.refresh(accountId)
    } catch (e) {
      deps.log(`account ${accountId}: live refresh failed: ${kindOf(e)}`)
    }
  }

  const request = (entry: Entry, accountId: number): void => {
    if (stopped || entries.get(accountId) !== entry || entry.waiting) return
    void read(entry, accountId)
  }

  const closeStream = async (accountId: number, entry: Entry): Promise<void> => {
    try {
      await entry.stream?.close()
    } catch (e) {
      deps.log(`account ${accountId}: live close failed: ${kindOf(e)}`)
    }
  }

  /** `epoch` is the account's when `account` was read: after a later `reopen` nothing is opened or stored here. */
  async function open(account: BrokerAccountRow, epoch: number | undefined): Promise<void> {
    const stale = (): boolean => epochs.get(account.id) !== epoch
    if (stale()) return
    const previous = entries.get(account.id)
    let session: PlatformSession | null = null
    try {
      session = await deps.sessions.session(account)
    } catch (e) {
      deps.log(`account ${account.id}: live open failed: ${kindOf(e)}`)
    }
    if (stale()) return
    if (session !== null && previous?.session === session && (previous.stream !== null || previous.status === 'off')) return
    if (previous) await closeStream(account.id, previous)
    if (stale()) return
    if (session === null) {
      entries.set(account.id, { session: null, stream: null, status: 'down', wasDown: false, waiting: false })
      return
    }
    const entry: Entry = { session, stream: null, status: 'off', wasDown: false, waiting: false }
    entries.set(account.id, entry)
    if (!session.notices) return
    entry.status = 'down'
    try {
      entry.stream = session.notices({
        notice: () => request(entry, account.id),
        state: (s) => {
          if (stopped || entries.get(account.id) !== entry) return
          entry.status = s
          if (s === 'down') {
            entry.wasDown = true
            return
          }
          const reopened = owed.delete(account.id)
          if (!entry.wasDown && !reopened) return
          entry.wasDown = false
          request(entry, account.id)
        },
        trouble: (t) => deps.log(`account ${account.id}: live trouble ${t.code}`),
      })
    } catch (e) {
      deps.log(`account ${account.id}: live open failed: ${kindOf(e)}`)
    }
  }

  return {
    refreshAccounts: () => serial(async () => {
      if (stopped) return
      try {
        const read = new Map(epochs)
        const rows = await deps.accounts()
        const wanted = new Set(rows.map((r) => r.id))
        for (const [id, entry] of [...entries]) {
          if (wanted.has(id)) continue
          entries.delete(id)
          await closeStream(id, entry)
        }
        for (const row of rows) await open(row, read.get(row.id))
      } catch (e) {
        deps.log(`live refresh failed: ${kindOf(e)}`)
      }
    }),

    ensure: (accountId) => serial(async () => {
      if (stopped) return
      try {
        const held = entries.get(accountId)
        if (held && held.session !== null && (held.stream !== null || held.status === 'off')) return
        const epoch = epochs.get(accountId)
        const row = (await deps.accounts()).find((r) => r.id === accountId)
        if (row) await open(row, epoch)
      } catch (e) {
        deps.log(`account ${accountId}: live open failed: ${kindOf(e)}`)
      }
    }),

    reopen(accountId) {
      if (stopped) return Promise.resolve()
      epochs.set(accountId, (epochs.get(accountId) ?? 0) + 1)
      const held = entries.get(accountId)
      entries.set(accountId, { session: null, stream: null, status: 'down', wasDown: false, waiting: false })
      owed.add(accountId)
      const closing = held ? closeStream(accountId, held) : Promise.resolve()
      return serial(async () => {
        await closing
        if (stopped) return
        try {
          const epoch = epochs.get(accountId)
          const row = (await deps.accounts()).find((r) => r.id === accountId)
          if (row) await open(row, epoch)
          else if (epochs.get(accountId) === epoch) {
            entries.delete(accountId)
            owed.delete(accountId)
          }
        } catch (e) {
          deps.log(`account ${accountId}: live open failed: ${kindOf(e)}`)
        }
      })
    },

    state: (accountId) => entries.get(accountId)?.status ?? 'off',

    stop: () => serial(async () => {
      stopped = true
      const held = [...entries]
      entries.clear()
      for (const [id, entry] of held) await closeStream(id, entry)
    }),
  }
}
