import { test, expect } from 'bun:test'
import { LOCK_CHECK_TIMEOUT_MS } from '../src/db/server-lock'
import { SET, DB, GET, MINE, HOLDER, NAME, OPEN, GONE, AGAIN, fakeDb, settle, held, until } from './server-lock-fakes'

test('release stops the checks and ends the connection; a second release does nothing', async () => {
  const db = fakeDb({})
  const { lock, tick, timer } = await held(db.connect)
  await lock.release()
  await lock.release()
  expect(timer.stopped).toBe(true)
  expect(db.conns[0]).toMatchObject({ ends: 1, destroys: 1 })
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
  expect(db.conns[1]).toMatchObject({ ends: 0, destroys: 1 })
  expect([lost, lines]).toEqual([[], [GONE]])
})

test('a check that never answers counts as failed after the timeout, and the replacement takes the lock', async () => {
  expect(LOCK_CHECK_TIMEOUT_MS).toBe(10_000)
  const db = fakeDb({ hang: MINE, endHangs: true }, {})
  const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
  await tick()
  await until(() => db.conns[1]?.statements.length === 3)
  await settle()
  expect(db.conns[0]).toMatchObject({ ends: 0, destroys: 1 })
  expect(db.conns[1]!.statements).toEqual(OPEN(0))
  await tick()
  expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
  expect(db.conns[1]!.ends).toBe(0)
  expect([lost, lines]).toEqual([[], [GONE, AGAIN]])
})

test('a replacement connect that never answers is a failed check, and the next tick tries again', async () => {
  let open = () => {}
  const gate = new Promise<void>((resolve) => (open = resolve))
  const db = fakeDb({ mine: new Error('gone') }, { gate }, {})
  const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
  await tick()
  await until(() => lines.length === 2)
  await tick()
  expect(db.conns[1]!.statements).toEqual(OPEN(0))
  expect(lost).toEqual([])
  // the connection that arrives after all is closed, and nothing is asked of it
  open()
  await settle()
  expect(db.conns[2]).toEqual({ statements: [], ends: 0, destroys: 1 })
})

for (const [statement, hang] of [['SET', SET], ['SELECT DATABASE', DB], ['GET_LOCK', GET], ['IS_USED_LOCK', HOLDER]] as const) {
  test(`a replacement statement that never answers is a failed check (${statement})`, async () => {
    const db = fakeDb({ mine: new Error('gone') }, { got: 0, hang, endHangs: true }, {})
    const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
    await tick()
    await until(() => lines.length === 2)
    expect(db.conns[1]).toMatchObject({ ends: 0, destroys: 1 })
    await tick()
    expect(db.conns[2]!.statements).toEqual(OPEN(0))
    expect(db.conns[2]!.ends).toBe(0)
    expect(lost).toEqual([])
  })
}

test('release during a hung check destroys the replacement before it returns, and reports nothing', async () => {
  const db = fakeDb({ mine: new Error('gone') }, { hang: GET })
  const { lock, tick, lost, lines } = await held(db.connect)
  await tick()
  await lock.release()
  expect(db.conns[1]).toMatchObject({ ends: 0, destroys: 1 })
  expect([lost, lines]).toEqual([[], [GONE]])
})

test('release during a check waiting on the lock connection destroys it and says no goodbye', async () => {
  const db = fakeDb({ hang: MINE })
  const { lock, tick, lost, lines } = await held(db.connect)
  await tick()
  await lock.release()
  expect(db.conns[0]).toMatchObject({ ends: 0, destroys: 1 })
  expect(db.connects()).toBe(1)
  expect([lost, lines]).toEqual([[], []])
})

test('release does not wait for an end that never answers, and closes all the same', async () => {
  const db = fakeDb({ endHangs: true })
  const { lock } = await held(db.connect, { checkTimeoutMs: 5 })
  await lock.release()
  expect(db.conns[0]).toMatchObject({ ends: 1, destroys: 1 })
})
