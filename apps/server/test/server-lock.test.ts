import { test, expect } from 'bun:test'
import { MINE, HOLDER, NAME, OPEN, FREE, GONE, AGAIN, fakeDb, settle, held, type Script } from './server-lock-fakes'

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
    expect(db.conns[0]).toMatchObject({ ends: 0, destroys: 1 })
    expect(db.conns[1]!.statements).toEqual(OPEN(0))
    await tick()
    expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
    expect(db.conns[1]!.ends).toBe(0)
    expect(db.connects()).toBe(2)
    expect(lost).toEqual([])
  })
}

test('an id not read by this lock during the outage is a loss at once, and later ticks do nothing', async () => {
  const db = fakeDb({ mine: new Error('gone') }, { got: 0, holder: 99 })
  const { tick, lost, timer } = await held(db.connect)
  await tick()
  expect(db.conns[1]!.statements).toEqual([...OPEN(0), [HOLDER, [NAME]]])
  expect(lost).toEqual(['st_db_prod'])
  expect(timer.stopped).toBe(true)
  expect(db.conns[1]).toMatchObject({ ends: 1, destroys: 0 })
  await tick()
  await tick()
  expect(lost).toEqual(['st_db_prod'])
  expect(db.connects()).toBe(2)
})

test('a refused re-take whose holder reads NULL is not a loss, and the next check takes the lock', async () => {
  const free: Script = { got: 0, holder: null }
  const db = fakeDb({ mine: new Error('gone') }, free, free, {})
  let now = 0
  const { tick, lost, lines, timer } = await held(db.connect, { now: () => now })
  await tick()
  expect(db.conns[1]!.statements).toEqual([...OPEN(0), [HOLDER, [NAME]]])
  expect(db.conns[1]).toMatchObject({ ends: 1, destroys: 0 })
  expect(lines).toEqual([GONE, FREE])
  now = 500_000
  await tick()
  expect(lost).toEqual([])
  expect(timer.stopped).toBe(false)
  await tick()
  await tick()
  expect(db.conns[3]!.statements).toEqual([...OPEN(0), [MINE, [NAME]]])
  expect(lines).toEqual([GONE, FREE, FREE, AGAIN])
})

test('an onLost that throws is logged, and no check follows', async () => {
  const db = fakeDb({ mine: new Error('gone') }, { got: 0, holder: 99 })
  const { tick, lines, timer } = await held(db.connect, {
    onLost: () => {
      throw new Error('boom')
    },
  })
  await tick()
  await tick()
  expect(lines).toHaveLength(2)
  expect(lines[1]).toContain('st_db_prod')
  expect(lines[1]).toContain('boom')
  expect(timer.stopped).toBe(true)
  expect(db.conns[1]!.ends).toBe(1)
  expect(db.connects()).toBe(2)
})

test('the database stays down for three ticks: three log lines, no onLost, held again on the fourth', async () => {
  const down = new Error('connect ECONNREFUSED')
  const db = fakeDb({ mine: new Error('gone') }, down, down, down, {})
  const { tick, lost, lines } = await held(db.connect)
  await tick()
  await tick()
  await tick()
  expect(lines).toHaveLength(4)
  for (const line of lines.slice(1)) {
    expect(line).toContain('st_db_prod')
    expect(line).toContain('connect ECONNREFUSED')
  }
  expect(lost).toEqual([])
  await tick()
  expect(db.conns[1]!.statements).toEqual(OPEN(0))
  await tick()
  expect(db.conns[1]!.statements.at(-1)).toEqual([MINE, [NAME]])
  expect(lines).toHaveLength(5)
  expect(db.connects()).toBe(5)
})

test('an outage logs one line when it starts and one when it ends, however many checks fail; healthy checks log nothing', async () => {
  const down = new Error('connect ECONNREFUSED')
  const second: Script = {}
  const db = fakeDb({ mine: new Error('gone') }, down, down, second, {})
  const { tick, lines } = await held(db.connect)
  await tick()
  await tick()
  await tick()
  const failed = expect.stringContaining('ECONNREFUSED')
  expect(lines).toEqual([GONE, failed, failed, AGAIN])
  await tick()
  await tick()
  expect(lines).toHaveLength(4)
  second.mine = new Error('gone')
  await tick()
  expect(lines).toEqual([GONE, failed, failed, AGAIN, GONE, AGAIN])
})

test('a query error while taking it again logs one line, ends that connection and tries again', async () => {
  const db = fakeDb({ mine: new Error('gone') }, { got: null }, {})
  const { tick, lost, lines } = await held(db.connect)
  await tick()
  expect(db.conns[1]).toMatchObject({ ends: 0, destroys: 1 })
  expect(lines).toHaveLength(2)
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
