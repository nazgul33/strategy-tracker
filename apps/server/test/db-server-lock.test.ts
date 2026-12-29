import { test, expect } from 'bun:test'
import { describeIf } from './db-gate'
import { takeServerLock, mysqlConnect, lockNameOf, type Connect, type LockConn, type LockOptions, type LockResult } from '../src/db/server-lock'

const TIMEOUT = 30_000

const databaseUrl = () => process.env.TEST_DATABASE_URL!
const databaseName = () => new URL(databaseUrl()).pathname.slice(1)

const gone = () => `[server-lock] no longer holds the lock on database ${databaseName()}; taking it again`
const again = () => `[server-lock] holds the lock on database ${databaseName()} again`

const take = (opts: Partial<LockOptions> = {}) => takeServerLock(mysqlConnect(databaseUrl()), { onLost: () => {}, ...opts })

function lockOf(result: LockResult) {
  if (!result.held) throw new Error('the lock was refused')
  return result.lock
}

async function until(done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error('timed out')
    await Bun.sleep(20)
  }
}

describeIf('the server lock (db)', () => {
  test('the second taker is refused while the first holds, and succeeds after the first lets go', async () => {
    const first = lockOf(await take())
    try {
      const lines: string[] = []
      expect(await take({ waitSeconds: 1, log: (line) => lines.push(line) })).toEqual({ held: false, database: databaseName() })
      expect(lines).toEqual([`[server-lock] another session holds the lock on database ${databaseName()}; waiting up to 1 seconds`])
    } finally {
      await first.release()
    }
    const third = lockOf(await take({ waitSeconds: 1 }))
    await third.release()
  }, TIMEOUT)

  test('a holder whose connection is killed is replaced', async () => {
    let tick = () => {}
    const lost: string[] = []
    const lines: string[] = []
    const lock = lockOf(await take({
      onLost: (database) => lost.push(database),
      log: (line) => lines.push(line),
      every: (_ms, fn) => {
        tick = fn
        return { stop: () => {} }
      },
    }))
    const other = await mysqlConnect(databaseUrl())()
    const holder = async () => (await other.query('SELECT IS_USED_LOCK(?) AS id', [lockNameOf(databaseName())]))[0]!.id as number | null
    try {
      const before = await holder()
      expect(before).not.toBeNull()
      await other.query('KILL ?', [before])
      await until(async () => (await holder()) === null)
      tick()
      await until(async () => (await holder()) !== null)
      expect(await holder()).not.toBe(before)
      expect(lost).toEqual([])
      await until(async () => lines.length === 2)
      expect(lines).toEqual([gone(), again()])
    } finally {
      await lock.release()
      await other.end()
    }
  }, TIMEOUT)

  test('a re-take while the old session is still alive is not a loss', async () => {
    const real = mysqlConnect(databaseUrl())
    let first: LockConn | undefined
    let dead = false
    const connect: Connect = async () => {
      const conn = await real()
      if (first) return conn
      first = conn
      return {
        query: async (sql, params) => {
          if (dead) throw new Error('connection lost')
          return conn.query(sql, params)
        },
        // the database must not learn that the lock gave this connection up
        end: async () => {
          if (!dead) await conn.end()
        },
        destroy: () => {
          if (!dead) conn.destroy()
        },
      }
    }
    let tick = () => {}
    const lost: string[] = []
    const lines: string[] = []
    const lock = lockOf(await takeServerLock(connect, {
      onLost: (database) => lost.push(database),
      log: (line) => lines.push(line),
      every: (_ms, fn) => {
        tick = fn
        return { stop: () => {} }
      },
    }))
    const other = await real()
    const holder = async () => (await other.query('SELECT IS_USED_LOCK(?) AS id', [lockNameOf(databaseName())]))[0]!.id as number | null
    try {
      const before = await holder()
      dead = true
      tick()
      await until(async () => lines.length === 2)
      const refused = `[server-lock] the old connection still holds the lock (connection ${before}); trying again`
      expect(lines).toEqual([gone(), refused])
      expect(await holder()).toBe(before)
      await other.query('KILL ?', [before])
      await until(async () => (await holder()) === null)
      tick()
      await until(async () => (await holder()) !== null)
      expect(await holder()).not.toBe(before)
      expect(lost).toEqual([])
      await until(async () => lines.length === 3)
      expect(lines).toEqual([gone(), refused, again()])
    } finally {
      await lock.release()
      await first!.end()
      first!.destroy()
      await other.end()
    }
  }, TIMEOUT)
})
