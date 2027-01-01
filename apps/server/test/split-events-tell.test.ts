import { describe, expect, test } from 'bun:test'
import { withRunLock } from '../src/domain/run-lock'
import { takeSendTurn } from '../src/domain/send-turns'
import type { SplitPauseRun } from '../src/domain/split-open'
import { openRunEvent, openSplitEvents } from '../src/wire/split-events'
import { KINDS, PREV, TODAY, activeWithTold, failAfter, oneRun, quietConsole, splitEventsFixture } from './split-events-fixture'

quietConsole()

type Fixture = Awaited<ReturnType<typeof splitEventsFixture>>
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

  test.each(['mr', 'ib'] as const)('%s: a write that fails after a re-pause: the next call tells of the voided day', async (kind) => {
    const { x, run } = await activeWithTold(kind)
    if (kind === 'mr') await x.mrRows(run.id)
    else await x.fixIb(run.id)
    if (kind === 'mr') failAfter(x, x.w.repos.splitEventRepo, 'open')
    else failAfter(x, x.w.repos.ibDayCancelRepo, 'cancel')
    await x.pass()
    expect(await x.status(run)).toEqual(['paused'])
    await x.pass()
    await x.pass()
    expect(x.told.map((t) => [t.what, t.event.effectiveOn])).toEqual([['pause', TODAY]])
  })

  test('a failure after the IB day was cancelled lets the send turn go and leaves the row for the passes', async () => {
    const { x, run } = await activeWithTold('ib')
    await x.fixIb(run.id)
    failAfter(x, x.w.repos.ibDayCancelRepo, 'cancel')
    await x.pass()
    expect(x.w.f.ib.logs.filter((l) => l.kind === 'cancelled').map((l) => l.delivery)).toEqual(['none'])
    await takeSendTurn(x.w.repos.ibDayLogRepo, run.id).wait()
  }, 1000)

  test.each([
    ['a pass', (x: Fixture, _run: SplitPauseRun) => { x.w.recorded(); return x.pass() }],
    ['openRunEvent', (x: Fixture, run: SplitPauseRun) => openRunEvent(x.deps, run, missing, x.tell)],
  ] as const)('the send turn of a cancelled IB day is let go when the run cannot be read again in %s', async (_name, call) => {
    const { x, run } = await oneRun('ib')
    await x.fixIb(run.id)
    failAfter(x, x.w.repos.ibDayCancelRepo, 'cancel', [[x.w.repos.runRepo, 'get']])
    await call(x, run)
    expect(x.told).toEqual([])
    expect(x.w.f.ib.logs.filter((l) => l.kind === 'cancelled').map((l) => l.delivery)).toEqual(['none'])
    await takeSendTurn(x.w.repos.ibDayLogRepo, run.id).wait()
  }, 1000)

  test('the send turn of a removed split is let go when a later event of the pass cannot be closed', async () => {
    const { x, run } = await oneRun('ib')
    x.w.event(run.id, { effectiveOn: '2027-01-20', toldAt: 5 })
    x.w.event(run.id, { found: 'pending', toldAt: 5 })
    await x.fixIb(run.id)
    failAfter(x, x.w.repos.ibDayCancelRepo, 'cancel', [[x.w.repos.splitEventRepo, 'close']])
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.closedAt])).toEqual([['removed', null], ['pending', null]])
    expect(x.w.f.ib.logs.filter((l) => l.kind === 'cancelled').map((l) => l.delivery)).toEqual(['none'])
    await takeSendTurn(x.w.repos.ibDayLogRepo, run.id).wait()
  }, 1000)

  test.each([
    ['its record was removed', (x: Fixture) => { x.w.f.priceSplits.length = 0 }],
    ['its ratio was amended', (x: Fixture) => { x.w.f.priceSplits[0]!.numerator = 3 }],
  ] as const)('a write that fails after a told IB event changed because %s: the next call tells it', async (_name, change) => {
    const { x, run } = await oneRun('ib')
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pass()
    change(x)
    failAfter(x, x.w.repos.splitEventRepo, 'open')
    await x.pass()
    await x.pass()
    await x.pass()
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'pause'])
    expect((await x.events(run.id))[0]!.toldAt).not.toBeNull()
  })

  test('a day voided on a run he paused: a write that fails after it does not lose the message', async () => {
    const { x, run } = await oneRun('ib')
    await x.w.repos.ibRunRepo.updateStatus(run.id, 'paused', null)
    x.w.jump()
    await x.pass()
    x.told.length = 0
    await x.fixIb(run.id)
    x.w.recorded()
    failAfter(x, x.w.repos.ibDayCancelRepo, 'cancel')
    await x.pass()
    await x.pass()
    await x.pass()
    expect(await x.mark(run.id)).toEqual({ cause: 'split', splitOn: TODAY })
    expect(x.told.map((t) => t.what)).toEqual(['pause'])
  })

  test.each(['mr', 'vr'] as const)('a failure right after an %s run was answered by itself does not lose the message', async (kind) => {
    const { x } = await oneRun(kind, 0)
    x.w.jump()
    await x.pass()
    x.w.recorded()
    failAfter(x, x.w.repos.runSplitRepo, 'insert')
    await x.pass()
    await x.pass()
    await x.pass()
    expect(x.told.map((t) => t.event.closedBy)).toEqual([null, 'answered'])
  })

  test('a run with no shares that is not answered by itself keeps its told mark', async () => {
    const { x, run } = await oneRun('mr', 0)
    await x.w.repos.fillRepo.insert({ runId: run.id, bucketIdx: 1, side: 'buy', ticker: 'TQQQ', shares: 5, price: 600_000n, fee: 0, filledOn: TODAY, source: 'manual' })
    x.w.recorded()
    for (let i = 0; i < 3; i++) await x.pass()
    expect(x.w.f.runSplits.answers).toEqual([])
    expect((await x.events(run.id))[0]!.toldAt).not.toBeNull()
    expect(x.told).toHaveLength(1)
  })
})

