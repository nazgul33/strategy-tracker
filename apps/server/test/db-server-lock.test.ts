import { test, expect } from 'bun:test'
import { describeIf } from './db-gate'
import { takeServerLock, mysqlConnect, lockNameOf, type LockOptions, type LockResult } from '../src/db/server-lock'

const TIMEOUT = 30_000

const databaseUrl = () => process.env.TEST_DATABASE_URL!
const databaseName = () => new URL(databaseUrl()).pathname.slice(1)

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
      expect(await take({ waitSeconds: 1 })).toEqual({ held: false, database: databaseName() })
    } finally {
      await first.release()
    }
    const third = lockOf(await take({ waitSeconds: 1 }))
    await third.release()
  }, TIMEOUT)

  test('a holder whose connection is killed is replaced', async () => {
    let tick = () => {}
    const lost: string[] = []
    const lock = lockOf(await take({
      onLost: (database) => lost.push(database),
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
    } finally {
      await lock.release()
      await other.end()
    }
  }, TIMEOUT)
})
