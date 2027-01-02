import { describe, expect, test } from 'bun:test'
import { answerSplit } from '../src/domain/run-split-answer'
import { openRunEvent } from '../src/wire/split-events'
import { KINDS, PREV, PREV2, TODAY, oneRun, quietConsole, splitEventsFixture } from './split-events-fixture'

quietConsole()

const missing = { effectiveOn: PREV, found: 'missing', numerator: null, denominator: null, recorded: false, source: 'prices', seen: null } as const

describe('a later finding, and a finding only IB sees', () => {
  test('an IB event that becomes recorded turns its suspicion into the owner\'s hold and tells', async () => {
    const { x, run } = await oneRun('ib')
    x.w.jump()
    await x.pass()
    expect((await x.holds(run.id)).map((h) => [h.reason, h.splitTrigger, h.priceBefore, h.priceAfter]))
      .toEqual([['split-suspected', 'premarket', 1_201_000n, 604_000n]])
    x.w.recorded()
    await x.pass()
    expect((await x.holds(run.id)).map((h) => [h.reason, h.splitTrigger, h.priceBefore, h.priceAfter])).toEqual([['owner', null, null, null]])
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'recorded'])
  })

  test.each(KINDS)('the ratio of an open %s event is amended: no second pause, told with the old one', async (kind) => {
    const { x, run } = await oneRun(kind)
    if (kind === 'ib') await x.fixIb(run.id)
    x.w.recorded()
    await x.pass()
    x.w.f.priceSplits[0]!.numerator = 3
    await x.pass()
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.numerator, e.denominator, e.closedAt])).toEqual([[3, 1, null]])
    expect(x.told.map((t) => [t.what, t.ratioWas])).toEqual([['pause', null], ['pause', { numerator: 2, denominator: 1 }]])
    expect(x.told.at(-1)!.event.numerator).toBe(3)
    expect(x.told.at(-1)!.cancelled).toBeNull()
    // IB is told again as an untold row, so a send that fails is tried again; MR and VR keep the told row and are asked again
    expect([x.told.at(-1)!.event.toldAt === null, x.told.at(-1)!.event.askedAt]).toEqual([kind === 'ib', null])
    expect(x.w.f.ib.logs.filter((l) => l.kind === 'cancelled')).toHaveLength(kind === 'ib' ? 1 : 0)
    expect(await x.holds(run.id)).toHaveLength(kind === 'ib' ? 1 : 0)
  })

  test('IB: amended after the run resumed: open again and paused, with the old ratio handed on', async () => {
    const { x, run } = await oneRun('ib')
    x.w.recorded()
    await x.pass()
    await x.resume(run.id)
    x.w.f.priceSplits[0]!.numerator = 3
    await x.pass()
    expect(await x.status(run)).toEqual(['paused'])
    expect((await x.events(run.id)).map((e) => [e.numerator, e.closedAt])).toEqual([[3, null]])
    expect(x.told.map((t) => [t.what, t.ratioWas])).toEqual([['pause', null], ['pause', { numerator: 2, denominator: 1 }]])
    expect((await x.holds(run.id)).map((h) => [h.reason, h.toDate])).toEqual([['owner', TODAY], ['owner', null]])
  })

  test('the mark of a voided IB day carries the day of the event, not today (a jump between two closes)', async () => {
    const { x, run } = await oneRun('ib')
    await x.fixIb(run.id)
    x.w.close(PREV2, 1_201_000n)
    x.w.close(PREV, 604_000n)
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.effectiveOn, e.found])).toEqual([[PREV, 'jump']])
    expect(await x.mark(run.id)).toEqual({ cause: 'split', splitOn: PREV })
    expect((await x.holds(run.id)).map((h) => [h.fromDate, h.splitTrigger])).toEqual([[TODAY, 'closes']])
  })

  test('the mark of a voided IB day carries the day of the event, not today (missing closes)', async () => {
    const { x, run } = await oneRun('ib')
    await x.fixIb(run.id)
    await openRunEvent(x.deps, run, missing, x.tell)
    expect((await x.events(run.id)).map((e) => [e.effectiveOn, e.found])).toEqual([[PREV, 'missing']])
    expect(await x.mark(run.id)).toEqual({ cause: 'split', splitOn: PREV })
    expect((await x.holds(run.id)).map((h) => [h.splitTrigger, h.priceBefore, h.priceAfter])).toEqual([['missing', null, null]])
  })

  test('an event that moves to another day leaves the mark of the day as it is', async () => {
    const { x, run } = await oneRun('ib')
    await x.fixIb(run.id)
    x.w.jump()
    await x.pass()
    x.w.recorded(PREV)
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.effectiveOn, e.found])).toEqual([[PREV, 'recorded']])
    expect(await x.mark(run.id)).toEqual({ cause: 'split', splitOn: TODAY })
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'recorded'])
  })

  test('openRunEvent pauses the one run for missing closes, once', async () => {
    const x = await splitEventsFixture({ ib: true })
    const run = x.runs.ib!
    const other = await x.w.run('ib', 0, ' tqqq')
    await openRunEvent(x.deps, run, missing, x.tell)
    await openRunEvent(x.deps, run, missing, x.tell)
    expect(await x.status(run, other)).toEqual(['paused', 'active'])
    expect(x.told.map((t) => [t.runId, t.what])).toEqual([[run.id, 'pause']])
    await x.resume(run.id, PREV)
    await openRunEvent(x.deps, run, missing, x.tell)
    expect(await x.status(run)).toEqual(['active'])
    expect(x.told).toHaveLength(1)
  })

  test('openRunEvent keeps the stronger finding of the same split', async () => {
    const { x, run } = await oneRun('ib')
    x.w.recorded()
    await openRunEvent(x.deps, run, missing, x.tell)
    expect((await x.events(run.id)).map((e) => [e.effectiveOn, e.found])).toEqual([[TODAY, 'recorded']])
  })

  test('openRunEvent leaves a split answered "no split" alone (MR)', async () => {
    const { x, run } = await oneRun('mr')
    await openRunEvent(x.deps, run, missing, x.tell)
    const ref = { id: run.id, strategy: 'mr' as const, ticker: 'TQQQ', status: 'paused' as const, pauseCause: 'split' as const, createdAt: run.createdAt }
    await answerSplit(x.w.repos, ref, { effectiveOn: PREV, kind: 'none', sharesBefore: 30 }, TODAY, 5)
    await openRunEvent(x.deps, run, missing, x.tell)
    await x.pass()
    expect(await x.status(run)).toEqual(['active'])
    expect((await x.events(run.id)).map((e) => e.closedBy)).toEqual(['answered'])
    expect(x.told).toHaveLength(1)
  })

  test('openRunEvent leaves a split answered "no split" alone (IB), and opens one of another time', async () => {
    const { x, run } = await oneRun('ib')
    const old = { ...missing, effectiveOn: '2027-01-20' }
    await openRunEvent(x.deps, run, old, x.tell)
    await x.w.repos.ibCorrectionRepo.insert({
      runId: run.id, effectiveOn: '2027-01-20', kind: 'none', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null,
    })
    await x.w.repos.splitEventRepo.close(run.id, '2027-01-20', { closedBy: 'answered', at: 5, activate: true, ibHoldEndsOn: TODAY })
    await openRunEvent(x.deps, run, old, x.tell)
    expect(await x.status(run)).toEqual(['active'])
    expect(x.told).toHaveLength(1)
    await openRunEvent(x.deps, run, missing, x.tell)
    expect(await x.status(run)).toEqual(['paused'])
    expect(x.told.map((t) => t.event.effectiveOn)).toEqual(['2027-01-20', PREV])
  })

  test.each(KINDS)('%s: a run an earlier split paused has was "active" when its split comes back', async (kind) => {
    const { x, run } = await oneRun(kind)
    const entry = x.w.due()
    await x.pass()
    await x.w.repos.splitCalendarRepo.dismiss(entry.id)
    await x.pass()
    x.w.recorded()
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.was, e.closedAt])).toEqual([['recorded', 'active', null]])
    expect(await x.cause(run)).toBe('split')
  })

  test('IB he paused: the suspicion of a jump ends when its record comes, and no second hold of his opens', async () => {
    const { x, run } = await oneRun('ib')
    await x.w.repos.ibRunRepo.updateStatus(run.id, 'paused')
    await x.w.repos.ibHoldRepo.insert({ runId: run.id, fromDate: PREV, toDate: null, reason: 'owner' })
    x.w.jump()
    await x.pass()
    x.w.recorded()
    await x.pass()
    expect((await x.holds(run.id)).map((h) => [h.reason, h.fromDate, h.toDate])).toEqual([['owner', PREV, null], ['split-suspected', TODAY, TODAY]])
  })
})
