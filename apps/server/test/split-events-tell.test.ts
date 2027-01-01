import { describe, expect, test } from 'bun:test'
import { withRunLock } from '../src/domain/run-lock'
import { openRunEvent, openSplitEvents } from '../src/wire/split-events'
import { KINDS, PREV, oneRun, quietConsole, splitEventsFixture } from './split-events-fixture'

quietConsole()

const missing = { effectiveOn: PREV, found: 'missing', numerator: null, denominator: null, recorded: false, source: 'prices', seen: null } as const

describe('telling the owner of a split', () => {
  test('the message of a run answered by itself that reached no chat is sent again', async () => {
    const { x } = await oneRun('mr', 0)
    x.w.recorded()
    x.failing.send = 1
    for (let i = 0; i < 3; i++) await x.pass()
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'pause'])
  })

  test('a run with no shares that was asked is answered by itself when the ratio comes, and told', async () => {
    const { x, run } = await oneRun('mr', 0)
    x.w.jump()
    await x.pass()
    x.w.recorded()
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.closedBy])).toEqual([['recorded', 'answered']])
    expect(x.told.map((t) => t.event.closedBy)).toEqual([null, 'answered'])
  })

  test.each(KINDS)('N5: a %s pause that reached no chat is sent again by the next call', async (kind) => {
    const { x } = await oneRun(kind)
    x.w.recorded()
    x.failing.send = 1
    for (let i = 0; i < 3; i++) await x.pass()
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'pause'])
  })

  test.each(['mr', 'vr'] as const)('the %s question fails once, and the next call sends it', async (kind) => {
    const { x, run } = await oneRun(kind)
    x.w.recorded()
    x.failing.ask = 1
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.toldAt !== null, e.askedAt])).toEqual([[true, null]])
    await x.pass()
    await x.pass()
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'pause'])
    expect((await x.events(run.id))[0]!.askedAt).not.toBeNull()
  })

  test('an IB run is told once and never asked', async () => {
    const { x } = await oneRun('ib')
    x.w.recorded()
    await x.pass()
    await x.pass()
    expect(x.told).toHaveLength(1)
  })

  test('a closed run gets nothing', async () => {
    const { x, run } = await oneRun('mr')
    await x.w.repos.runRepo.updateStatus(run.id, 'closed')
    x.w.recorded()
    await x.pass()
    await openRunEvent(x.deps, run, missing, x.tell)
    expect(await x.events(run.id)).toEqual([])
    expect(x.told).toEqual([])
  })

  test('tells under no run lock', async () => {
    const x = await splitEventsFixture()
    x.w.recorded()
    const locked: number[] = []
    await openSplitEvents(x.deps, undefined, async (_deps, run) => { await withRunLock(run.id, async () => { locked.push(run.id) }) })
    expect(locked).toHaveLength(3)
  }, 1000)

  test('a tell that throws lets the cancel\'s send turn go', async () => {
    const { x, run } = await oneRun('ib')
    await x.fixIb(run.id)
    x.w.recorded()
    let done = 0
    await openSplitEvents(x.deps, undefined, async (_deps, _run, _event, _what, cancelled) => {
      const turn = cancelled!.turn!
      cancelled!.turn = { wait: turn.wait, done: () => { done += 1; turn.done() } }
      throw new Error('send down')
    })
    expect(done).toBe(1)
  })

  test('never rejects when the run list cannot be read', async () => {
    const x = await splitEventsFixture()
    x.w.repos.runRepo.list = async () => { throw new Error('db down') }
    await expect(openSplitEvents(x.deps, 'TQQQ', x.tell)).resolves.toBeUndefined()
    expect(x.told).toEqual([])
  })

  test('it pauses with no tell handed in', async () => {
    const x = await splitEventsFixture()
    x.w.recorded()
    await openSplitEvents(x.deps)
    expect(await x.status(x.runs.mr!, x.runs.vr!, x.runs.ib!)).toEqual(['paused', 'paused', 'paused'])
  })
})
