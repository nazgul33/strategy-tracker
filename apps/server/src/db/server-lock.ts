import mysql from 'mysql2/promise'

export const LOCK_WAIT_SECONDS = 90
export const LOCK_SESSION_TIMEOUT_SECONDS = 60
export const LOCK_CHECK_MS = 20_000
export const LOCK_CHECK_TIMEOUT_MS = 10_000
const LOCK_NAME_LIMIT = 64

/** One connection outside the pool. `query` resolves the rows of one statement. */
export interface LockConn { query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>; end(): Promise<void> }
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
  let held = false
  try {
    const { database, id } = await open(conn)
    held = await getLock(conn, lockNameOf(database), opts.waitSeconds ?? LOCK_WAIT_SECONDS)
    if (!held) return { held: false, database }
    return { held: true, lock: keepLock(connect, conn, database, id, opts) }
  } finally {
    if (!held) await end(conn)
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
    }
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
  let checking = false
  let stopped = false
  let cut = () => {}

  const limit = <T>(answer: Promise<T>) => within(timeoutMs, answer, (give) => (cut = give))
  const bounded = (c: LockConn): LockConn => ({ query: (sql, params) => limit(c.query(sql, params)), end: () => c.end() })

  const dial = async () => {
    const dialled = connect()
    try {
      return await limit(dialled)
    } catch (e) {
      // one that arrives too late is nobody's
      dialled.then(drop, () => {})
      throw e
    }
  }

  const holds = () => {
    goneAt = null
    own.clear()
    own.add(id)
  }

  const retake = async (since: number) => {
    drop(conn)
    const next = await dial()
    let taken = false
    try {
      const ask = bounded(next)
      const replacement = await open(ask)
      // known before GET_LOCK is sent, whose answer may be lost
      own.add(replacement.id)
      const held = await getLock(ask, name, 0)
      if (stopped) return
      if (held) {
        taken = true
        conn = next
        id = replacement.id
        holds()
        return
      }
      const rows = await ask.query('SELECT IS_USED_LOCK(?) AS holder', [name])
      if (stopped) return
      // after a silent loss MariaDB keeps this server's old session, and its lock, until `wait_timeout`
      if (own.has(Number(rows[0]?.holder)) && now() - since <= LOCK_WAIT_SECONDS * 1000) {
        log('[server-lock] the old connection still holds the lock; trying again')
        return
      }
      stop()
      opts.onLost(database)
    } finally {
      if (!taken) drop(next)
    }
  }

  const check = async () => {
    if (checking || stopped) return
    checking = true
    try {
      const mine = await stillHolds(bounded(conn), name)
      if (stopped) return
      if (mine) holds()
      else {
        goneAt ??= now()
        await retake(goneAt)
      }
    } catch (e) {
      if (!stopped) log(`[server-lock] could not take the lock on database ${database} again, trying at the next check: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      checking = false
    }
  }

  const timer = (opts.every ?? everyInterval)(opts.checkMs ?? LOCK_CHECK_MS, () => void check())
  const stop = () => {
    stopped = true
    timer.stop()
  }

  return {
    database,
    async release() {
      if (stopped) return
      stop()
      cut()
      await within(timeoutMs, end(conn)).catch(() => {})
    },
  }
}

/** The statements of a new connection before its GET_LOCK. */
async function open(conn: LockConn): Promise<{ database: string; id: number }> {
  await conn.query(`SET SESSION wait_timeout = ${LOCK_SESSION_TIMEOUT_SECONDS}`)
  const row = (await conn.query('SELECT DATABASE() AS db, CONNECTION_ID() AS id'))[0]!
  return { database: String(row.db), id: Number(row.id) }
}

async function getLock(conn: LockConn, name: string, waitSeconds: number): Promise<boolean> {
  const got = (await conn.query('SELECT GET_LOCK(?, ?) AS got', [name, waitSeconds]))[0]?.got
  if (got === null || got === undefined) throw new Error(`GET_LOCK answered NULL for ${name}`)
  return Number(got) === 1
}

async function stillHolds(conn: LockConn, name: string): Promise<boolean> {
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

// a connection that may hang: its `end` is not waited for
function drop(conn: LockConn): void {
  void end(conn)
}

function everyInterval(ms: number, fn: () => void): { stop(): void } {
  const timer = setInterval(fn, ms)
  return { stop: () => clearInterval(timer) }
}
