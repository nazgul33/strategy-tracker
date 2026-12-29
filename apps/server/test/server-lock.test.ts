import { test, expect } from 'bun:test'
import { takeServerLock, lockNameOf, type Connect, type LockOptions } from '../src/db/server-lock'

const SET = 'SET SESSION wait_timeout = 60'
const DB = 'SELECT DATABASE() AS db'
const GET = 'SELECT GET_LOCK(?, ?) AS got'
const MINE = 'SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS mine'
const NAME = 'st-server:st_db_prod'

interface Script {
  got?: number | null
  /** What the check answers, `1` when not given; an `Error` is a dead connection. */
  mine?: number | null | Error
  /** Holds the connect open until it resolves. */
  gate?: Promise<void>
}

/** One script per connect, in order; an `Error` in place of a script fails that connect. */
function fakeDb(...scripts: (Script | Error)[]) {
  const conns: { statements: [string, unknown[]?][]; ends: number }[] = []
  let connects = 0
  const connect: Connect = async () => {
    const script = scripts[connects++]
    if (!script) throw new Error('unscripted connect')
    if (script instanceof Error) throw script
    await script.gate
    const conn: (typeof conns)[number] = { statements: [], ends: 0 }
    conns.push(conn)
    return {
      async query(sql, params) {
        conn.statements.push(params ? [sql, params] : [sql])
        if (conn.ends) throw new Error('connection is closed')
        if (sql === DB) return [{ db: 'st_db_prod' }]
        if (sql === GET) return [{ got: script.got === undefined ? 1 : script.got }]
        if (sql !== MINE) return []
        if (script.mine instanceof Error) throw script.mine
        return [{ mine: script.mine === undefined ? 1 : script.mine }]
      },
      async end() {
        conn.ends++
      },
    }
  }
  return { connect, conns, connects: () => connects }
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

async function take(connect: Connect, extra: Partial<LockOptions> = {}) {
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

async function held(connect: Connect) {
  const taken = await take(connect)
  if (!taken.result.held) throw new Error('the lock was refused')
  return { ...taken, lock: taken.result.lock }
}

test('takes the lock: sets the session timeout, reads the database, asks with 90 seconds', async () => {
  const db = fakeDb({})
  const { lock, timer } = await held(db.connect)
  expect(db.conns[0]!.statements).toEqual([[SET], [DB], [GET, [NAME, 90]]])
  expect(lock.database).toBe('st_db_prod')
  expect(db.conns[0]!.ends).toBe(0)
  expect(timer.ms).toBe(20_000)
})

test('refused: GET_LOCK 0 ends the connection and reports the database', async () => {
  const db = fakeDb({ got: 0 })
  const { result, timer } = await take(db.connect)
  expect(result).toEqual({ held: false, database: 'st_db_prod' })
  expect(db.conns[0]!.ends).toBe(1)
  expect(timer.ms).toBe(0)
})

test('GET_LOCK NULL throws', async () => {
  const db = fakeDb({ got: null })
  await expect(take(db.connect)).rejects.toThrow('NULL')
  expect(db.conns[0]!.ends).toBe(1)
})

test('a connect error passes through unchanged and nothing else runs', async () => {
  const error = new Error('connect ECONNREFUSED')
  const db = fakeDb(error)
  await expect(take(db.connect)).rejects.toBe(error)
  expect(db.connects()).toBe(1)
  expect(db.conns).toEqual([])
})

test('lockNameOf cuts a long name to 64 characters', () => {
  expect(lockNameOf('st_db_prod')).toBe('st-server:st_db_prod')
  expect(lockNameOf('d'.repeat(80))).toBe(`st-server:${'d'.repeat(54)}`)
})

test('a check that still holds does nothing more', async () => {
  const db = fakeDb({})
  const { tick, lost, lines } = await held(db.connect)
  await tick()
  expect(db.conns[0]!.statements.slice(3)).toEqual([[MINE, [NAME]]])
  expect(db.conns[0]!.ends).toBe(0)
  expect(db.connects()).toBe(1)
  expect([lost, lines]).toEqual([[], []])
})

for (const [how, mine] of [['the query throws', new Error('gone')], ['the lock is free', null], ['another holds it', 0]] as const) {
  test(`a dead connection is replaced and the lock taken again with wait 0 (${how})`, async () => {
    const db = fakeDb({ mine }, {})
    const { tick, lost } = await held(db.connect)
    await tick()
    expect(db.conns[0]!.ends).toBe(1)
    expect(db.conns[1]!.statements).toEqual([[SET], [GET, [NAME, 0]]])
    await tick()
    expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
    expect(db.conns[1]!.ends).toBe(0)
    expect(db.connects()).toBe(2)
    expect(lost).toEqual([])
  })
}

test('a lock another server took calls onLost once, and later ticks do nothing', async () => {
  const db = fakeDb({ mine: new Error('gone') }, { got: 0 })
  const { tick, lost, timer } = await held(db.connect)
  await tick()
  expect(lost).toEqual(['st_db_prod'])
  expect(timer.stopped).toBe(true)
  expect(db.conns[1]!.ends).toBe(1)
  await tick()
  await tick()
  expect(lost).toEqual(['st_db_prod'])
  expect(db.connects()).toBe(2)
})

test('the database stays down for three ticks: three log lines, no onLost, held again on the fourth', async () => {
  const down = new Error('connect ECONNREFUSED')
  const db = fakeDb({ mine: new Error('gone') }, down, down, down, {})
  const { tick, lost, lines } = await held(db.connect)
  await tick()
  await tick()
  await tick()
  expect(lines).toHaveLength(3)
  for (const line of lines) {
    expect(line).toContain('st_db_prod')
    expect(line).toContain('connect ECONNREFUSED')
  }
  expect(lost).toEqual([])
  await tick()
  expect(db.conns[1]!.statements).toEqual([[SET], [GET, [NAME, 0]]])
  await tick()
  expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
  expect(lines).toHaveLength(3)
  expect(db.connects()).toBe(5)
})

test('a query error while taking it again logs one line, ends that connection and tries again', async () => {
  const db = fakeDb({ mine: new Error('gone') }, { got: null }, {})
  const { tick, lost, lines } = await held(db.connect)
  await tick()
  expect(db.conns[1]!.ends).toBe(1)
  expect(lines).toHaveLength(1)
  await tick()
  expect(db.conns[2]!.statements).toEqual([[SET], [GET, [NAME, 0]]])
  expect(db.conns[2]!.ends).toBe(0)
  expect(lost).toEqual([])
})

test('a tick fired while a check is running starts no second check', async () => {
  let open = () => {}
  const gate = new Promise<void>((resolve) => (open = resolve))
  const db = fakeDb({ mine: new Error('gone') }, { gate })
  const { tick } = await held(db.connect)
  await tick()
  await tick()
  expect(db.connects()).toBe(2)
  expect(db.conns[0]!.statements.filter(([sql]) => sql === MINE)).toHaveLength(1)
  open()
  await settle()
  await tick()
  expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
})

test('release stops the checks and ends the connection; a second release does nothing', async () => {
  const db = fakeDb({})
  const { lock, tick, timer } = await held(db.connect)
  await lock.release()
  await lock.release()
  expect(timer.stopped).toBe(true)
  expect(db.conns[0]!.ends).toBe(1)
  await tick()
  expect(db.conns[0]!.statements).toHaveLength(3)
  expect(db.connects()).toBe(1)
})

for (const got of [1, 0]) {
  test(`release during a reconnect ends the new connection and reports nothing (GET_LOCK ${got})`, async () => {
    let open = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    const db = fakeDb({ mine: new Error('gone') }, { gate, got })
    const { lock, tick, lost } = await held(db.connect)
    await tick()
    await lock.release()
    open()
    await settle()
    expect(db.conns[1]!.ends).toBe(1)
    expect(lost).toEqual([])
  })
}
