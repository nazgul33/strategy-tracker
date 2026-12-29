import mysql from 'mysql2/promise'

export const LOCK_WAIT_SECONDS = 90
export const LOCK_SESSION_TIMEOUT_SECONDS = 60
export const LOCK_CHECK_MS = 20_000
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
}

export async function takeServerLock(connect: Connect, opts: LockOptions): Promise<LockResult> {
  const conn = await connect()
  let held = false
  try {
    await setSessionTimeout(conn)
    const database = String((await conn.query('SELECT DATABASE() AS db'))[0]!.db)
    held = await getLock(conn, lockNameOf(database), opts.waitSeconds ?? LOCK_WAIT_SECONDS)
    if (!held) return { held: false, database }
    return { held: true, lock: keepLock(connect, conn, database, opts) }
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

function keepLock(connect: Connect, first: LockConn, database: string, opts: LockOptions): ServerLock {
  const name = lockNameOf(database)
  const log = opts.log ?? ((line: string) => console.error(line))
  let conn = first
  let checking = false
  let stopped = false

  const retake = async () => {
    await end(conn)
    if (stopped) return
    const next = await connect()
    let held = false
    try {
      await setSessionTimeout(next)
      held = await getLock(next, name, 0)
    } finally {
      // `release` may have run while this was connecting
      if (!held || stopped) await end(next)
    }
    if (stopped) return
    if (held) {
      conn = next
      return
    }
    stop()
    opts.onLost(database)
  }

  const check = async () => {
    if (checking || stopped) return
    checking = true
    try {
      if (!(await stillHolds(conn, name))) await retake()
    } catch (e) {
      log(`[lock] could not take the lock on database ${database} again, trying at the next check: ${e instanceof Error ? e.message : String(e)}`)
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
      await end(conn)
    },
  }
}

async function setSessionTimeout(conn: LockConn): Promise<void> {
  await conn.query(`SET SESSION wait_timeout = ${LOCK_SESSION_TIMEOUT_SECONDS}`)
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

async function end(conn: LockConn): Promise<void> {
  await conn.end().catch(() => {})
}

function everyInterval(ms: number, fn: () => void): { stop(): void } {
  const timer = setInterval(fn, ms)
  return { stop: () => clearInterval(timer) }
}
