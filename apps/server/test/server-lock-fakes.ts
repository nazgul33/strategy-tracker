import { takeServerLock, type Connect, type LockOptions } from '../src/db/server-lock'

export const SET = 'SET SESSION wait_timeout = 60'
export const DB = 'SELECT DATABASE() AS db, CONNECTION_ID() AS id'
export const GET = 'SELECT GET_LOCK(?, ?) AS got'
export const MINE = 'SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS mine'
export const HOLDER = 'SELECT IS_USED_LOCK(?) AS holder'
export const NAME = 'st-server:st_db_prod'
export const OPEN = (wait: number): [string, unknown[]?][] => [[SET], [DB], [GET, [NAME, wait]]]
export const OWN_HOLDS = (id: number) => `[server-lock] the old connection still holds the lock (connection ${id}); trying again`
export const FREE = '[server-lock] the lock is free again; taking it at the next check'
export const GONE = '[server-lock] no longer holds the lock on database st_db_prod; taking it again'
export const AGAIN = '[server-lock] holds the lock on database st_db_prod again'
export const WAITING = (seconds: number) => `[server-lock] another session holds the lock on database st_db_prod; waiting up to ${seconds} seconds`

export interface Script {
  got?: number | null
  /** What the check answers, `1` when not given; an `Error` is a dead connection. */
  mine?: number | null | Error
  /** Holds the connect open until it resolves. */
  gate?: Promise<void>
  /** What `IS_USED_LOCK` answers after a refusal. */
  holder?: number | null
  /** A statement that never answers. */
  hang?: string
  /** What a `GET_LOCK` that waits answers, `got` when not given. */
  waited?: number | null
  hangWaited?: boolean
  waitedAfterMs?: number
  endHangs?: boolean
}

const never = new Promise<never>(() => {})

/** One script per connect, in order; an `Error` in place of a script fails that connect. The nth connect has connection id n. */
export function fakeDb(...scripts: (Script | Error)[]) {
  // `ends` are goodbyes, `destroys` forced closes
  const conns: { statements: [string, unknown[]?][]; ends: number; destroys: number }[] = []
  let connects = 0
  const connect: Connect = async () => {
    const script = scripts[connects++]
    const id = connects
    if (!script) throw new Error('unscripted connect')
    if (script instanceof Error) throw script
    await script.gate
    const conn: (typeof conns)[number] = { statements: [], ends: 0, destroys: 0 }
    conns.push(conn)
    return {
      async query(sql, params) {
        conn.statements.push(params ? [sql, params] : [sql])
        if (conn.ends || conn.destroys) throw new Error('connection is closed')
        if (sql === script.hang) return never
        if (sql === DB) return [{ db: 'st_db_prod', id }]
        if (sql === HOLDER) return [{ holder: script.holder ?? null }]
        if (sql === GET) {
          const waits = params![1] !== 0
          if (waits && script.hangWaited) return never
          if (waits && script.waitedAfterMs) await Bun.sleep(script.waitedAfterMs)
          const got = waits && script.waited !== undefined ? script.waited : script.got
          return [{ got: got === undefined ? 1 : got }]
        }
        if (sql !== MINE) return []
        if (script.mine instanceof Error) throw script.mine
        return [{ mine: script.mine === undefined ? 1 : script.mine }]
      },
      async end() {
        conn.ends++
        if (script.endHangs) await never
      },
      destroy() {
        conn.destroys++
      },
    }
  }
  return { connect, conns, connects: () => connects }
}

export const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

export async function take(connect: Connect, extra: Partial<LockOptions> = {}) {
  const timer = { ms: 0, stopped: false, fn: () => {} }
  const lost: string[] = []
  const lines: string[] = []
  const result = await takeServerLock(connect, {
    onLost: (database) => lost.push(database),
    log: (line) => lines.push(line),
    every: (ms, fn) => {
      Object.assign(timer, { ms, fn })
      return { stop: () => void (timer.stopped = true) }
    },
    ...extra,
  })
  // fires even after stop, as a tick already queued would
  const tick = async () => {
    timer.fn()
    await settle()
  }
  return { result, timer, lost, lines, tick }
}

export async function held(connect: Connect, extra: Partial<LockOptions> = {}) {
  const taken = await take(connect, extra)
  if (!taken.result.held) throw new Error('the lock was refused')
  return { ...taken, lock: taken.result.lock }
}

export async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await Bun.sleep(1)
  }
}
