import { test, expect, spyOn } from 'bun:test'
import { GET, MINE, HOLDER, NAME, OPEN, OWN_HOLDS, GONE, AGAIN, fakeDb, held, until, type Script } from './server-lock-fakes'

test("a re-take refused by this server's own old connection is not a loss: no onLost, one log line, held again once the old session is gone", async () => {
  const db = fakeDb({ mine: new Error('gone') }, { got: 0, holder: 1 }, {})
  const { tick, lost, lines, timer } = await held(db.connect)
  await tick()
  expect(db.conns[1]!.statements).toEqual([...OPEN(0), [HOLDER, [NAME]]])
  expect(db.conns[1]).toMatchObject({ ends: 1, destroys: 0 })
  expect(lost).toEqual([])
  expect(lines).toEqual([GONE, OWN_HOLDS(1)])
  expect(timer.stopped).toBe(false)
  await tick()
  await tick()
  expect(db.conns[2]!.statements).toEqual([...OPEN(0), [MINE, [NAME]]])
  expect(db.conns[2]!.ends).toBe(0)
  expect(lost).toEqual([])
  expect(lines).toEqual([GONE, OWN_HOLDS(1), AGAIN])
})

test("a replacement whose GET_LOCK answer was lost is this server's own session: the next re-take refused by that id is not a loss", async () => {
  const db = fakeDb({ mine: new Error('gone') }, { hang: GET }, { got: 0, holder: 2 }, {})
  const { tick, lost, lines } = await held(db.connect, { checkTimeoutMs: 5 })
  await tick()
  await until(() => lines.length === 2)
  await tick()
  expect(db.conns[2]!.statements).toEqual([...OPEN(0), [HOLDER, [NAME]]])
  expect(lost).toEqual([])
  expect(lines[2]).toBe(OWN_HOLDS(2))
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

test('an own session still holding 90 seconds after it was first seen holding is a loss', async () => {
  const own: Script = { got: 0, holder: 1 }
  const db = fakeDb({ mine: new Error('gone') }, new Error('connect ECONNREFUSED'), own, own, own)
  let now = 5_000
  const { tick, lost, timer } = await held(db.connect, { now: () => now })
  await tick()
  now = 50_000
  await tick()
  now = 140_000
  await tick()
  expect(lost).toEqual([])
  now += 1
  await tick()
  expect(lost).toEqual(['st_db_prod'])
  expect(timer.stopped).toBe(true)
  await tick()
  expect(lost).toEqual(['st_db_prod'])
  expect(db.connects()).toBe(5)
})

test('the clock starts again when the holder changes to another own id', async () => {
  const second: Script = { got: 0, holder: 2 }
  const db = fakeDb({ mine: new Error('gone') }, { got: 0, holder: 1 }, second, second, second)
  let now = 0
  const { tick, lost } = await held(db.connect, { now: () => now })
  await tick()
  now = 80_000
  await tick()
  now = 170_000
  await tick()
  expect(lost).toEqual([])
  now += 1
  await tick()
  expect(lost).toEqual(['st_db_prod'])
})

test('a lock read as free clears the clock: the same own id seen holding again has its own 90 seconds', async () => {
  const own: Script = { got: 0, holder: 1 }
  const db = fakeDb({ mine: new Error('gone') }, own, { got: 0, holder: null }, own)
  let now = 0
  const { tick, lost } = await held(db.connect, { now: () => now })
  await tick()
  now = 50_000
  await tick()
  now = 100_000
  await tick()
  expect(lost).toEqual([])
})

test("a database unreachable for 100 seconds whose first answer names this server's own old session is not a loss", async () => {
  const db = fakeDb({ mine: new Error('gone') }, new Error('connect ECONNREFUSED'), { got: 0, holder: 1 }, {})
  let now = 0
  const { tick, lost, lines } = await held(db.connect, { now: () => now })
  await tick()
  now = 100_000
  await tick()
  expect(lost).toEqual([])
  await tick()
  expect(lost).toEqual([])
  expect(lines).toEqual([GONE, expect.stringContaining('ECONNREFUSED'), OWN_HOLDS(1), AGAIN])
})

test("a replacement whose GET_LOCK answer was lost 100 seconds into the outage is this server's own, not a loss", async () => {
  const db = fakeDb({ mine: new Error('gone') }, new Error('connect ECONNREFUSED'), { hang: GET }, { got: 0, holder: 3 }, {})
  let now = 0
  const { tick, lost, lines } = await held(db.connect, { now: () => now, checkTimeoutMs: 5 })
  await tick()
  now = 100_000
  await tick()
  await until(() => lines.length === 3)
  now = 120_000
  await tick()
  expect(lost).toEqual([])
  await tick()
  expect(lost).toEqual([])
  expect(lines.slice(3)).toEqual([OWN_HOLDS(3), AGAIN])
})

test("after the lock is taken again, the replacement's id is this server's own and the next outage has its own 90 seconds", async () => {
  const db = fakeDb({ mine: new Error('gone') }, { mine: new Error('gone') }, { got: 0, holder: 2 })
  let now = 0
  const { tick, lost, lines } = await held(db.connect, { now: () => now })
  await tick()
  now = 500_000
  await tick()
  expect(lost).toEqual([])
  expect(lines).toEqual([GONE, AGAIN, GONE, OWN_HOLDS(2)])
})

test('a wall-clock jump is not a loss: the default clock is monotonic', async () => {
  const own: Script = { got: 0, holder: 1 }
  const db = fakeDb({ mine: new Error('gone') }, own, own, own)
  const { tick, lost } = await held(db.connect)
  const wall = spyOn(Date, 'now').mockReturnValue(1_000)
  try {
    await tick()
    wall.mockReturnValue(3_600_000)
    await tick()
    expect(lost).toEqual([])
    const later = performance.now() + 100_000
    const monotonic = spyOn(performance, 'now').mockReturnValue(later)
    try {
      await tick()
    } finally {
      monotonic.mockRestore()
    }
    expect(lost).toEqual(['st_db_prod'])
  } finally {
    wall.mockRestore()
  }
})
