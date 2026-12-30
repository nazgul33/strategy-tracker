import { test, expect } from 'bun:test'
import { createHash } from 'node:crypto'
import { lockNameOf } from '../src/db/server-lock'
import { SET, DB, GET, NAME, OPEN, WAITING, fakeDb, take, held } from './server-lock-fakes'

test('takes a free lock: sets the session timeout, reads the database, asks without a wait and logs nothing', async () => {
  const db = fakeDb({})
  const { lock, timer, lines } = await held(db.connect)
  expect(db.conns[0]!.statements).toEqual(OPEN(0))
  expect(lock.database).toBe('st_db_prod')
  expect(db.conns[0]!.ends).toBe(0)
  expect(timer.ms).toBe(20_000)
  expect(lines).toEqual([])
})

test('a lock that is not free is waited for up to 90 seconds, said once', async () => {
  const db = fakeDb({ got: 0, waited: 1 })
  const { lines } = await held(db.connect)
  expect(db.conns[0]!.statements).toEqual([...OPEN(0), [GET, [NAME, 90]]])
  expect(lines).toEqual([WAITING(90)])
  expect(db.conns[0]).toMatchObject({ ends: 0, destroys: 0 })
})

test('refused: the waited ask answers 0, the connection ends and the database is reported', async () => {
  const db = fakeDb({ got: 0 })
  const { result, timer, lines } = await take(db.connect)
  expect(result).toEqual({ held: false, database: 'st_db_prod' })
  expect(db.conns[0]!.statements).toEqual([...OPEN(0), [GET, [NAME, 90]]])
  expect(db.conns[0]).toMatchObject({ ends: 1, destroys: 0 })
  expect(timer.ms).toBe(0)
  expect(lines).toEqual([WAITING(90)])
})

// not `expect().rejects`: it waits past the test timeout, so a take with no limit would hang the run instead of failing
const failure = (taking: Promise<unknown>) => taking.then(() => 'taken', (e: Error) => e.message)

for (const [which, script] of [['the first ask', { got: null }], ['the waited ask', { got: 0, waited: null }]] as const) {
  test(`GET_LOCK NULL throws (${which})`, async () => {
    const db = fakeDb(script)
    await expect(take(db.connect)).rejects.toThrow('NULL')
    expect(db.conns[0]).toMatchObject({ ends: 0, destroys: 1 })
  })
}

test('a connect error passes through unchanged and nothing else runs', async () => {
  const error = new Error('connect ECONNREFUSED')
  const db = fakeDb(error)
  await expect(take(db.connect)).rejects.toBe(error)
  expect(db.connects()).toBe(1)
  expect(db.conns).toEqual([])
})

for (const [statement, hang] of [['SET', SET], ['SELECT DATABASE', DB], ['GET_LOCK', GET]] as const) {
  test(`a first take whose ${statement} never answers throws after the limit and closes the socket`, async () => {
    const db = fakeDb({ hang })
    expect(await failure(take(db.connect, { waitSeconds: 0.01, checkTimeoutMs: 5 }))).toBe('no answer within 5 ms')
    expect(db.conns[0]).toMatchObject({ ends: 0, destroys: 1 })
  })
}

test('a waited ask that never answers throws after its wait and the limit, and closes the socket', async () => {
  const db = fakeDb({ got: 0, hangWaited: true })
  expect(await failure(take(db.connect, { waitSeconds: 0.01, checkTimeoutMs: 5 }))).toBe('no answer within 15 ms')
  expect(db.conns[0]).toMatchObject({ ends: 0, destroys: 1 })
})

test('the waited ask is given its wait on top of the limit', async () => {
  const db = fakeDb({ got: 0, waited: 1, waitedAfterMs: 20 })
  const { lock } = await held(db.connect, { waitSeconds: 0.5, checkTimeoutMs: 5 })
  expect(lock.database).toBe('st_db_prod')
})

test('a lock name that fits is st-server:<database>', () => {
  expect(lockNameOf('st_db_prod')).toBe('st-server:st_db_prod')
  expect(lockNameOf('d'.repeat(54))).toBe(`st-server:${'d'.repeat(54)}`)
})

test('a lock name that does not fit is cut and ends with a hash of the whole database name', () => {
  const [prod, staging] = [`${'d'.repeat(54)}_prod`, `${'d'.repeat(54)}_staging`]
  expect(lockNameOf(prod)).not.toBe(lockNameOf(staging))
  for (const database of [prod, staging]) {
    const mark = createHash('sha256').update(database).digest('hex').slice(0, 8)
    expect(lockNameOf(database)).toBe(`st-server:${'d'.repeat(45)}:${mark}`)
    expect(lockNameOf(database)).toHaveLength(64)
    expect(lockNameOf(database)).toBe(lockNameOf(database))
  }
})
