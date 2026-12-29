import mysql from 'mysql2/promise'

export const LOCK_WAIT_SECONDS = 90
export const LOCK_SESSION_TIMEOUT_SECONDS = 60
export const LOCK_CHECK_MS = 20_000
export const LOCK_CHECK_TIMEOUT_MS = 10_000
const LOCK_NAME_LIMIT = 64

/** One connection outside the pool. `query` resolves the rows of one statement; `end` says goodbye to the server; `destroy` closes the socket at once and never waits. */
export interface LockConn { query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>; end(): Promise<void>; destroy(): void }
type Ask = Pick<LockConn, 'query'>
export type Connect = () => Promise<LockConn>

/** `st-server:<database>`, cut to 64 characters. */
export function lockNameOf(database: string): string {
  return `st-server:${database}`.slice(0, LOCK_NAME_LIMIT)
}

export interface ServerLock { database: string; release(): Promise<void> }
export type LockResult = { held: true; lock: ServerLock } | { held: false; database: string }

export interface LockOptions {
  /** Another server holds the lock after this one lost its connection. Called once; no check runs after it. */
  onLost: (database: string) => void
  waitSeconds?: number                        // default LOCK_WAIT_SECONDS
  checkMs?: number                            // default LOCK_CHECK_MS
  every?: (ms: number, fn: () => void) => { stop(): void }   // default setInterval
  log?: (line: string) => void                // default console.error
  now?: () => number                          // default Date.now
  checkTimeoutMs?: number                     // default LOCK_CHECK_TIMEOUT_MS
}

export async function takeServerLock(connect: Connect, opts: LockOptions): Promise<LockResult> {
  const conn = await connect()
  try {
    const { database, id } = await open(conn)
    if (await getLock(conn, lockNameOf(database), opts.waitSeconds ?? LOCK_WAIT_SECONDS)) {
      return { held: true, lock: keepLock(connect, conn, database, id, opts) }
    }
    await end(conn)
    return { held: false, database }
  } catch (e) {
    conn.destroy()
    throw e
  }
}

/** The real connection: `mysql2/promise` `createConnection({ uri })`. */
export function mysqlConnect(databaseUrl: string): Connect {
  return async () => {
    const conn = await mysql.createConnection({ uri: databaseUrl })
    // An `error` event nobody listens to ends the process; the check finds a dead connection by its query.
    conn.on('error', () => {})
    return {
      query: async (sql, params) => (await conn.query(sql, params))[0] as Record<string, unknown>[],
      end: () => conn.end(),
      destroy: () => forceClose(conn),
    }
  }
}

/** Closes the socket at once: mysql2's own `end` and `destroy` leave it for the server to close, which a silent one never does. Never throws. */
function forceClose(conn: mysql.Connection): void {
  try {
    // the driver's untyped inside; without it, its own `destroy` is what is left
    const stream = (conn as unknown as { connection?: { stream?: { destroy?: () => void } } }).connection?.stream
    if (typeof stream?.destroy === 'function') stream.destroy()
    else conn.destroy()
  } catch (e) {
    console.error(`[server-lock] could not close a database connection: ${messageOf(e)}`)
  }
}

function keepLock(connect: Connect, first: LockConn, database: string, firstId: number, opts: LockOptions): ServerLock {
  const name = lockNameOf(database)
  const log = opts.log ?? ((line: string) => console.error(line))
  const now = opts.now ?? Date.now
  const timeoutMs = opts.checkTimeoutMs ?? LOCK_CHECK_TIMEOUT_MS
  let conn = first
  let id = firstId
  // ids of this server's sessions that may hold the lock: an outage adds every replacement's
  const own = new Set([id])
  let goneAt: number | null = null
  let running: Promise<void> | null = null
  let stopped = false
  let cut = () => {}

  const limit = <T>(answer: Promise<T>) => within(timeoutMs, answer, (give) => (cut = give))
  const bounded = (c: LockConn): Ask => ({ query: (sql, params) => limit(c.query(sql, params)) })

  const dial = async () => {
    const dialled = connect()
    try {
      return await limit(dialled)
    } catch (e) {
      // one that arrives too late is nobody's
      dialled.then((late) => late.destroy(), () => {})
      throw e
    }
  }

  const holds = () => {
    goneAt = null
    own.clear()
    own.add(id)
  }

  const retake = async (since: number) => {
    conn.destroy()
    const next = await dial()
    // closed by force unless it answered all it was asked
    let leave = () => next.destroy()
    try {
      const ask = bounded(next)
      const replacement = await open(ask)
      // known before GET_LOCK is sent, whose answer may be lost
      own.add(replacement.id)
      const held = await getLock(ask, name, 0)
      if (stopped) return
      if (held) {
        leave = () => {}
        conn = next
        id = replacement.id
        holds()
        return
      }
      const holder = (await ask.query('SELECT IS_USED_LOCK(?) AS holder', [name]))[0]?.holder
      if (stopped) return
      leave = () => void end(next)
      if (holder === null || holder === undefined) {
        log('[server-lock] the lock is free again; taking it at the next check')
        return
      }
      // after a silent loss MariaDB keeps this server's old session, and its lock, until `wait_timeout`
      if (own.has(Number(holder)) && now() - since <= LOCK_WAIT_SECONDS * 1000) {
        log(`[server-lock] the old connection still holds the lock (connection ${Number(holder)}); trying again`)
        return
      }
      stop()
      // no check follows, so a failing `onLost` must not go unseen
      try {
        opts.onLost(database)
      } catch (e) {
        log(`[server-lock] another server took database ${database}, and stopping failed: ${messageOf(e)}`)
      }
    } finally {
      leave()
    }
  }

  const check = async () => {
    try {
      const mine = await stillHolds(bounded(conn), name)
      if (stopped) return
      if (mine) holds()
      else {
        goneAt ??= now()
        await retake(goneAt)
      }
    } catch (e) {
      if (!stopped) log(`[server-lock] could not take the lock on database ${database} again, trying at the next check: ${messageOf(e)}`)
    }
  }

  const tick = () => {
    if (running || stopped) return
    running = check().finally(() => (running = null))
  }

  const timer = (opts.every ?? everyInterval)(opts.checkMs ?? LOCK_CHECK_MS, tick)
  const stop = () => {
    stopped = true
    timer.stop()
  }

  return {
    database,
    async release() {
      if (stopped) return
      const inFlight = running
      stop()
      cut()
      // a goodbye only between checks: a check in flight may be waiting on a server that says nothing
      if (!inFlight) await within(timeoutMs, end(conn)).catch(() => {})
      // the server may have gone silent since the last check, and then never closes the socket
      conn.destroy()
      await inFlight
    },
  }
}

/** The statements of a new connection before its GET_LOCK. */
async function open(conn: Ask): Promise<{ database: string; id: number }> {
  await conn.query(`SET SESSION wait_timeout = ${LOCK_SESSION_TIMEOUT_SECONDS}`)
  const row = (await conn.query('SELECT DATABASE() AS db, CONNECTION_ID() AS id'))[0]!
  return { database: String(row.db), id: Number(row.id) }
}

async function getLock(conn: Ask, name: string, waitSeconds: number): Promise<boolean> {
  const got = (await conn.query('SELECT GET_LOCK(?, ?) AS got', [name, waitSeconds]))[0]?.got
  if (got === null || got === undefined) throw new Error(`GET_LOCK answered NULL for ${name}`)
  return Number(got) === 1
}

async function stillHolds(conn: Ask, name: string): Promise<boolean> {
  try {
    const rows = await conn.query('SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS mine', [name])
    return Number(rows[0]?.mine) === 1
  } catch {
    return false
  }
}

/** `answer`, unless it has not come within `ms`; `cut` is handed a way to give up sooner. */
async function within<T>(ms: number, answer: Promise<T>, cut?: (give: () => void) => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
    cut?.(() => reject(new Error('released')))
  })
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
  }
}

async function end(conn: LockConn): Promise<void> {
  await conn.end().catch(() => {})
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function everyInterval(ms: number, fn: () => void): { stop(): void } {
  const timer = setInterval(fn, ms)
  return { stop: () => clearInterval(timer) }
}
