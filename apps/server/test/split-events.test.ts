import { describe, expect, test } from 'bun:test'
import { answerSplit } from '../src/domain/run-split-answer'
import type { SplitPauseRun } from '../src/domain/split-open'
import { KINDS, PREV, TODAY, oneRun, quietConsole, splitEventsFixture, type SplitEventsFixture } from './split-events-fixture'

quietConsole()

/** What every pass may change. */
const snapshot = (x: SplitEventsFixture) => structuredClone({
  events: x.w.f.splitEvents.events, runs: x.w.f.runs, vr: x.w.f.vr.runs, ib: x.w.f.ib.runs, holds: x.w.f.ib.holds, logs: x.w.f.ib.logs,
  cancels: x.w.f.ib.cancels, orders: x.w.f.orders, answers: x.w.f.runSplits.answers,
})

describe('a split pauses every run on its ticker', () => {
  test('pauses the MR, the VR and the IB run on the ticker, and no run on another', async () => {
    const x = await splitEventsFixture()
    const other = await x.w.run('mr', 30, 'SOXL')
    const { mr, vr, ib } = x.runs as Required<typeof x.runs>
    await x.mrRows(mr.id)
    await x.fixIb(ib.id)
    x.w.recorded()
    await x.pass('TQQQ')
    expect(await x.status(mr, vr, ib, other)).toEqual(['paused', 'paused', 'paused', 'active'])
    expect([await x.cause(mr), await x.cause(vr), await x.cause(ib)]).toEqual(['split', 'split', 'split'])
    expect(x.w.f.splitEvents.events.map((e) => [e.runId, e.found, e.was])).toEqual(
      [[mr.id, 'recorded', 'active'], [vr.id, 'recorded', 'active'], [ib.id, 'recorded', 'active']])
    expect(await x.mrOrders(mr.id)).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    expect((await x.events(mr.id))[0]!.voidedIds).toHaveLength(2)
    expect(await x.mark(ib.id)).toEqual({ cause: 'split', splitOn: TODAY })
    expect((await x.holds(ib.id)).map((h) => [h.reason, h.fromDate, h.toDate])).toEqual([['owner', TODAY, null]])
    expect(x.told.map((t) => [t.runId, t.what, t.cancelled?.day ?? null])).toEqual([[mr.id, 'pause', null], [vr.id, 'pause', null], [ib.id, 'pause', TODAY]])
  })

  test('N3: the books of MR and VR are the same before and after', async () => {
    const x = await splitEventsFixture({ mr: 30, vr: 30 })
    await x.mrRows(x.runs.mr!.id)
    const books = () => structuredClone({
      states: [...x.w.f.states], fills: x.w.f.fills, ledger: x.w.f.ledger, vr: x.w.f.vr.fills, cash: x.w.f.vr.cash, cycles: x.w.f.vr.cycles,
    })
    const before = books()
    x.w.recorded()
    await x.pass()
    expect(await x.status(x.runs.mr!, x.runs.vr!)).toEqual(['paused', 'paused'])
    expect(books()).toEqual(before)
  })

  test.each(KINDS)('N2: %s: due, then pending, then recorded, then resumed: five more passes change nothing', async (kind) => {
    const { x, run } = await oneRun(kind)
    x.w.due()
    await x.pass()
    expect((await x.events(run.id))[0]!.found).toBe('due')
    x.w.pending()
    await x.pass()
    expect((await x.events(run.id))[0]!.found).toBe('pending')
    x.w.f.pendingSplits.length = 0
    x.w.recorded()
    await x.pass()
    expect((await x.events(run.id)).map((e) => e.found)).toEqual(['recorded'])
    expect(x.told.map((t) => t.what)).toEqual(kind === 'ib' ? ['pause', 'recorded'] : ['pause'])
    await x.resume(run.id)
    const before = snapshot(x)
    for (let i = 0; i < 5; i++) await x.pass()
    expect(snapshot(x)).toEqual(before)
    expect(x.told).toHaveLength(kind === 'ib' ? 2 : 1)
  })

  test.each(KINDS)('N1: %s: a split recorded, dropped and recorded again keeps the run paused', async (kind) => {
    const { x, run } = await oneRun(kind)
    for (const record of [true, false, true, false, true]) {
      if (record) x.w.recorded()
      else x.w.f.priceSplits.length = 0
      await x.pass()
      expect(await x.status(run)).toEqual(['paused'])
    }
    expect((await x.events(run.id)).map((e) => [e.found, e.closedAt])).toEqual([['recorded', null]])
  })

  test.each(KINDS)('%s: two findings in one pass pause once and tell of the older', async (kind) => {
    const { x, run } = await oneRun(kind)
    x.w.recorded()
    x.w.due('2027-01-20', 3, 1)
    await x.pass()
    expect((await x.events(run.id)).map((e) => e.effectiveOn)).toEqual(['2027-01-20'])
    expect(x.told.map((t) => t.event.effectiveOn)).toEqual(['2027-01-20'])
  })

  test('an answer to one of two splits: the next pass finds the other and pauses the run again', async () => {
    const { x, run } = await oneRun('mr')
    x.w.recorded('2027-01-20', 3, 1)
    x.w.recorded()
    await x.pass()
    const ref = { id: run.id, strategy: 'mr' as const, ticker: 'TQQQ', status: 'paused' as const, pauseCause: 'split' as const, createdAt: run.createdAt }
    await answerSplit(x.w.repos, ref, { effectiveOn: '2027-01-20', kind: 'none', sharesBefore: 30 }, TODAY, 5)
    expect(await x.status(run)).toEqual(['active'])
    await x.pass()
    expect(await x.status(run)).toEqual(['paused'])
    expect((await x.events(run.id)).map((e) => [e.effectiveOn, e.closedBy])).toEqual([['2027-01-20', 'answered'], [TODAY, null]])
    expect(x.told.map((t) => t.event.effectiveOn)).toEqual(['2027-01-20', TODAY])
  })

  test('the pause of one run fails: the others are paused, and the next call pauses it', async () => {
    const x = await splitEventsFixture()
    const { mr, vr, ib } = x.runs as Required<typeof x.runs>
    x.w.recorded()
    x.w.f.splitEvents.failOpen(mr.id)
    await x.pass()
    expect(await x.status(mr, vr, ib)).toEqual(['active', 'paused', 'paused'])
    await x.pass()
    expect(await x.status(mr, vr, ib)).toEqual(['paused', 'paused', 'paused'])
    expect(x.told.map((t) => t.runId)).toEqual([vr.id, ib.id, mr.id])
  })

  test.each(KINDS)('%s: a run whose ticker is stored in lower case is paused too', async (kind) => {
    const x = await splitEventsFixture({})
    const run = await x.w.run(kind, 30, ' tqqq')
    x.w.recorded()
    await x.pass('TQQQ')
    expect(await x.status(run)).toEqual(['paused'])
  })

  test.each(KINDS)('%s: an open event on an active run pauses it again', async (kind) => {
    const { x, run } = await oneRun(kind)
    x.w.recorded()
    x.w.event(run.id, { toldAt: 5, askedAt: 5 })
    await x.pass()
    expect([...(await x.status(run)), await x.cause(run)]).toEqual(['paused', 'split'])
    expect(x.told.map((t) => t.what)).toEqual(['pause'])
    await x.pass()
    expect(x.told).toHaveLength(1)
  })

  test.each(KINDS)('%s: a run he paused keeps its status and cause and gets its event', async (kind) => {
    const { x, run } = await oneRun(kind)
    await pausedByHim(x, run)
    x.w.recorded()
    await x.pass()
    expect([...(await x.status(run)), await x.cause(run)]).toEqual(['paused', null])
    expect((await x.events(run.id)).map((e) => [e.was, e.found])).toEqual([['paused', 'recorded']])
    expect(x.told.map((t) => t.what)).toEqual(['pause'])
    expect(await x.holds(run.id)).toHaveLength(kind === 'ib' ? 1 : 0)
  })

  // 'platform' stands for a cause that does not exist yet (rows 39 to 41).
  test.each(KINDS)('%s: a run paused for another cause gets its event as paused and keeps the cause', async (kind) => {
    const { x, run } = await oneRun(kind)
    const row = [...x.w.f.runs, ...x.w.f.vr.runs, ...x.w.f.ib.runs].find((r) => r.id === run.id)!
    Object.assign(row, { status: 'paused', pauseCause: 'platform' })
    x.w.recorded()
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.was, e.found])).toEqual([['paused', 'recorded']])
    expect<unknown[]>([...(await x.status(run)), await x.cause(run)]).toEqual(['paused', 'platform'])
  })

  test('an IB run he paused gets a split-suspected hold beside his own for a jump', async () => {
    const { x, run } = await oneRun('ib')
    await pausedByHim(x, run)
    x.w.jump()
    await x.pass()
    await x.pass()
    expect((await x.holds(run.id)).map((h) => [h.reason, h.splitTrigger ?? null])).toEqual([['owner', null], ['split-suspected', 'premarket']])
    expect(await x.cause(run)).toBeNull()
  })

  test.each([
    ['2027-02-10', '2027-02-10T21:00:00Z', '2027-02-11'],
    ['2027-11-26', '2027-11-26T18:00:00Z', '2027-11-29'],
  ])('%s: after the close the MR rows stay open and the IB day gets no mark', async (day, at, next) => {
    const x = await splitEventsFixture({ mr: 30, ib: true })
    const { mr, ib } = x.runs as Required<typeof x.runs>
    x.clock.at = new Date(at)
    await x.mrRows(mr.id, day)
    await x.fixIb(ib.id, day)
    x.w.recorded(day)
    await x.pass()
    expect(await x.status(mr, ib)).toEqual(['paused', 'paused'])
    expect(await x.mrOrders(mr.id)).toEqual([['open', null], ['open', null]])
    expect(await x.mark(ib.id, day)).toBeNull()
    expect((await x.holds(ib.id)).map((h) => h.fromDate)).toEqual([next])
    expect(x.told.map((t) => t.cancelled)).toEqual([null, null])
  })

  test('before the day has orders nothing is voided', async () => {
    const x = await splitEventsFixture({ mr: 30, ib: true })
    const { mr, ib } = x.runs as Required<typeof x.runs>
    x.clock.at = new Date('2027-02-10T11:00:00Z')
    x.w.recorded()
    await x.pass()
    expect((await x.events(mr.id))[0]!.voidedIds).toEqual([])
    expect(await x.mark(ib.id)).toBeNull()
    expect(x.w.f.ib.logs).toEqual([])
    expect((await x.holds(ib.id)).map((h) => h.fromDate)).toEqual([TODAY])
  })

  test.each(['mr', 'vr'] as const)('%s: a run with no shares and a known ratio is answered by itself and stays paused', async (kind) => {
    const { x, run } = await oneRun(kind, 0)
    x.w.recorded()
    await x.pass()
    expect(x.w.f.runSplits.answers.map((a) => [a.runId, a.kind, a.sharesAfter])).toEqual([[run.id, 'auto', 0]])
    expect((await x.events(run.id)).map((e) => [e.closedBy, e.toldAt !== null])).toEqual([['answered', true]])
    expect([...(await x.status(run)), await x.cause(run)]).toEqual(['paused', 'split'])
    expect(x.told.map((t) => [t.what, t.event.closedBy])).toEqual([['pause', 'answered']])
    await x.pass()
    expect(x.told).toHaveLength(1)
  })

  test.each(['mr', 'vr'] as const)('%s: a run with no shares and a jump is asked', async (kind) => {
    const { x, run } = await oneRun(kind, 0)
    x.w.jump()
    await x.pass()
    expect(x.w.f.runSplits.answers).toEqual([])
    expect((await x.events(run.id)).map((e) => [e.found, e.closedAt, e.askedAt !== null])).toEqual([['jump', null, true]])
  })

  test.each(['mr', 'vr'] as const)('%s: had_fills is set by a fill of the split\'s day and not by one before it', async (kind) => {
    const fill = { side: 'buy', shares: 5, price: 600_000n, fee: 0, source: 'manual' } as const
    for (const [filledOn, had] of [[TODAY, true], [PREV, false]] as const) {
      const { x, run } = await oneRun(kind)
      if (kind === 'mr') await x.w.repos.fillRepo.insert({ ...fill, runId: run.id, bucketIdx: 1, ticker: 'TQQQ', filledOn })
      else await x.w.repos.vrFillRepo.insert({ ...fill, runId: run.id, filledOn })
      x.w.recorded()
      await x.pass()
      expect((await x.events(run.id))[0]!.hadFills).toBe(had)
    }
  })
})

/** The owner's own pause: status without a cause; IB with his open hold. */
async function pausedByHim(x: SplitEventsFixture, run: SplitPauseRun): Promise<void> {
  if (run.strategy === 'mr') await x.w.repos.runRepo.updateStatus(run.id, 'paused')
  else if (run.strategy === 'vr') await x.w.repos.vrRunRepo.updateStatus(run.id, 'paused')
  else {
    await x.w.repos.ibRunRepo.updateStatus(run.id, 'paused')
    await x.w.repos.ibHoldRepo.insert({ runId: run.id, fromDate: PREV, toDate: null, reason: 'owner' })
  }
}
