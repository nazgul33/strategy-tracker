import { test, expect } from 'bun:test'
import { lockNameOf, LOCK_CHECK_TIMEOUT_MS } from '../src/db/server-lock'
import { SET, DB, GET, MINE, HOLDER, NAME, OPEN, OWN_HOLDS, fakeDb, settle, take, held, until, type Script } from './server-lock-fakes'

test('takes the lock: sets the session timeout, reads the database, asks with 90 seconds', async () => {
  const db = fakeDb({})
  const { lock, timer } = await held(db.connect)
  expect(db.conns[0]!.statements).toEqual(OPEN(90))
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
    expect(db.conns[1]!.statements).toEqual(OPEN(0))
    await tick()
    expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
    expect(db.conns[1]!.ends).toBe(0)
    expect(db.connects()).toBe(2)
    expect(lost).toEqual([])
  })
}

for (const holder of [99, null]) {
  test(`an id not read by this lock during the outage is a loss at once, and later ticks do nothing (holder ${holder})`, async () => {
    const db = fakeDb({ mine: new Error('gone') }, { got: 0, holder })
    const { tick, lost, timer } = await held(db.connect)
    await tick()
    expect(db.conns[1]!.statements).toEqual([...OPEN(0), [HOLDER, [NAME]]])
    expect(lost).toEqual(['st_db_prod'])
    expect(timer.stopped).toBe(true)
    expect(db.conns[1]!.ends).toBe(1)
    await tick()
    await tick()
    expect(lost).toEqual(['st_db_prod'])
    expect(db.connects()).toBe(2)
  })
}

test("a re-take refused by this server's own old connection is not a loss: no onLost, one log line, held again once the old session is gone", async () => {
  const db = fakeDb({ mine: new Error('gone') }, { got: 0, holder: 1 }, {})
  const { tick, lost, lines, timer } = await held(db.connect)
  await tick()
  expect(db.conns[1]!.statements).toEqual([...OPEN(0), [HOLDER, [NAME]]])
  expect(db.conns[1]!.ends).toBe(1)
  expect(lost).toEqual([])
  expect(lines).toEqual([OWN_HOLDS])
  expect(timer.stopped).toBe(false)
  await tick()
  await tick()
  expect(db.conns[2]!.statements).toEqual([...OPEN(0), [MINE, [NAME]]])
  expect(db.conns[2]!.ends).toBe(0)
  expect(lost).toEqual([])
  expect(lines).toEqual([OWN_HOLDS])
})

test("a replacement whose GET_LOCK answer was lost is this server's own session: the next re-take refused by that id is not a loss", async () => {
  const db = fakeDb({ mine: new Error('gone') }, { hang: GET }, { got: 0, holder: 2 }, {})
  const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
  await tick()
  await until(() => lines.length === 1)
  await tick()
  expect(db.conns[2]!.statements).toEqual([...OPEN(0), [HOLDER, [NAME]]])
  expect(lost).toEqual([])
  expect(lines[1]).toBe(OWN_HOLDS)
  await tick()
  await tick()
  expect(db.conns[3]!.statements).toEqual([...OPEN(0), [MINE, [NAME]]])
  expect(db.conns[3]!.ends).toBe(0)
  expect(lost).toEqual([])
})

for (const [whose, holder] of [['the lock connection', 1], ['a replacement', 2]] as const) {
  test(`own ids are forgotten once a check holds again (the id of ${whose} of the earlier outage)`, async () => {
    const db = fakeDb({ mine: new Error('gone') }, { got: null }, { mine: new Error('gone') }, { got: 0, holder })
    const { tick, lost } = await held(db.connect)
    await tick()
    await tick()
    expect(lost).toEqual([])
    await tick()
    expect(lost).toEqual(['st_db_prod'])
  })
}

test('the same id still holding 90 seconds after the connection was first found gone is a loss', async () => {
  const own: Script = { got: 0, holder: 1 }
  const db = fakeDb({ mine: new Error('gone') }, own, own, own)
  let now = 5_000
  const { tick, lost, timer } = await held(db.connect, { now: () => now })
  await tick()
  now += 90_000
  await tick()
  expect(lost).toEqual([])
  now += 1
  await tick()
  expect(lost).toEqual(['st_db_prod'])
  expect(timer.stopped).toBe(true)
  await tick()
  expect(lost).toEqual(['st_db_prod'])
  expect(db.connects()).toBe(4)
})

test("after the lock is taken again, the replacement's id is this server's own and the next outage has its own 90 seconds", async () => {
  const db = fakeDb({ mine: new Error('gone') }, { mine: new Error('gone') }, { got: 0, holder: 2 })
  let now = 0
  const { tick, lost, lines } = await held(db.connect, { now: () => now })
  await tick()
  now = 500_000
  await tick()
  expect(lost).toEqual([])
  expect(lines).toEqual([OWN_HOLDS])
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
  expect(db.conns[1]!.statements).toEqual(OPEN(0))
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
  expect(db.conns[2]!.statements).toEqual(OPEN(0))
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

test('release during a reconnect ends the late connection and reports nothing', async () => {
  let open = () => {}
  const gate = new Promise<void>((resolve) => (open = resolve))
  const db = fakeDb({ mine: new Error('gone') }, { gate })
  const { lock, tick, lost, lines } = await held(db.connect)
  await tick()
  await lock.release()
  open()
  await settle()
  expect(db.conns[1]!.ends).toBe(1)
  expect([lost, lines]).toEqual([[], []])
})

test('a check that never answers counts as failed after the timeout, and the replacement takes the lock', async () => {
  expect(LOCK_CHECK_TIMEOUT_MS).toBe(10_000)
  const db = fakeDb({ hang: MINE, endHangs: true }, {})
  const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
  await tick()
  await until(() => db.conns[1]?.statements.length === 3)
  await settle()
  expect(db.conns[0]!.ends).toBe(1)
  expect(db.conns[1]!.statements).toEqual(OPEN(0))
  await tick()
  expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
  expect(db.conns[1]!.ends).toBe(0)
  expect([lost, lines]).toEqual([[], []])
})

test('a replacement connect that never answers is a failed check, and the next tick tries again', async () => {
  let open = () => {}
  const gate = new Promise<void>((resolve) => (open = resolve))
  const db = fakeDb({ mine: new Error('gone') }, { gate }, {})
  const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
  await tick()
  await until(() => lines.length === 1)
  await tick()
  expect(db.conns[1]!.statements).toEqual(OPEN(0))
  expect(lost).toEqual([])
  // the connection that arrives after all is ended, and nothing is asked of it
  open()
  await settle()
  expect(db.conns[2]).toEqual({ statements: [], ends: 1 })
})

for (const [statement, hang] of [['SET', SET], ['SELECT DATABASE', DB], ['GET_LOCK', GET], ['IS_USED_LOCK', HOLDER]] as const) {
  test(`a replacement statement that never answers is a failed check (${statement})`, async () => {
    const db = fakeDb({ mine: new Error('gone') }, { got: 0, hang, endHangs: true }, {})
    const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
    await tick()
    await until(() => lines.length === 1)
    expect(db.conns[1]!.ends).toBe(1)
    await tick()
    expect(db.conns[2]!.statements).toEqual(OPEN(0))
    expect(db.conns[2]!.ends).toBe(0)
    expect(lost).toEqual([])
  })
}

test('release during a hung check drops the replacement at once and reports nothing', async () => {
  const db = fakeDb({ mine: new Error('gone') }, { hang: GET })
  const { lock, tick, lost, lines } = await held(db.connect)
  await tick()
  await lock.release()
  await settle()
  expect(db.conns[1]!.ends).toBe(1)
  expect([lost, lines]).toEqual([[], []])
})

test('release does not wait for an end that never answers', async () => {
  const db = fakeDb({ endHangs: true })
  const { lock } = await held(db.connect, { checkTimeoutMs: 5 })
  await lock.release()
  expect(db.conns[0]!.ends).toBe(1)
})
