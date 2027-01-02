import { describe, expect, test } from 'bun:test'
import { answerSplit } from '../src/domain/run-split-answer'
import { KINDS, PREV, TODAY, oneRun, quietConsole, splitEventsFixture } from './split-events-fixture'

quietConsole()

describe('when a split is gone', () => {
  test.each(KINDS)('%s: a due entry dismissed closes the event as gone, the run stays paused, and it is told', async (kind) => {
    const { x, run } = await oneRun(kind)
    const entry = x.w.due()
    await x.pass()
    await x.w.repos.splitCalendarRepo.dismiss(entry.id)
    await x.pass()
    expect((await x.events(run.id)).map((e) => e.closedBy)).toEqual(['gone'])
    expect([...(await x.status(run)), await x.cause(run)]).toEqual(['paused', 'split'])
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'gone'])
    await x.pass()
    expect(x.told).toHaveLength(2)
  })

  test.each(KINDS)('%s: a pending row dropped, the same', async (kind) => {
    const { x, run } = await oneRun(kind)
    x.w.pending()
    await x.pass()
    x.w.f.pendingSplits.length = 0
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.closedBy])).toEqual([['pending', 'gone']])
    expect(await x.status(run)).toEqual(['paused'])
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'gone'])
  })

  test.each(KINDS)('%s: gone is not written while the pending row still stands beside the dropped entry', async (kind) => {
    const { x, run } = await oneRun(kind)
    const entry = x.w.due()
    x.w.pending()
    await x.pass()
    await x.w.repos.splitCalendarRepo.dismiss(entry.id)
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.closedAt])).toEqual([['pending', null]])
    expect(x.told.map((t) => t.what)).toEqual(['pause'])
  })

  test('the event of a later split stays open while an older one is the open one', async () => {
    const { x, run } = await oneRun('mr')
    x.w.recorded()
    await x.pass()
    x.w.recorded('2027-01-20', 3, 1)
    await x.pass()
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.effectiveOn, e.closedAt])).toEqual([['2027-01-20', null], [TODAY, null]])
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'pause'])
  })

  test('a split he removed opens removed for the IB run that resumed, and for MR and VR that had answered', async () => {
    const x = await splitEventsFixture()
    const { mr, vr, ib } = x.runs as Required<typeof x.runs>
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pass()
    for (const run of [mr, vr]) {
      const ref = { id: run.id, strategy: run.strategy as 'mr' | 'vr', ticker: 'TQQQ', status: 'paused' as const, pauseCause: 'split' as const, createdAt: run.createdAt }
      await answerSplit(x.w.repos, ref, { effectiveOn: TODAY, kind: 'edited', sharesAfter: 60, cashInLieuCents: 0, sharesBefore: 30 }, TODAY, 5)
    }
    await x.resume(ib.id)
    expect(await x.status(mr, vr, ib)).toEqual(['active', 'active', 'active'])
    await x.mrRows(mr.id)
    await x.fixIb(ib.id)
    x.w.f.priceSplits.length = 0
    x.told.length = 0
    await x.pass()
    expect(await x.status(mr, vr, ib)).toEqual(['paused', 'paused', 'paused'])
    for (const run of [mr, vr, ib]) {
      expect((await x.events(run.id)).map((e) => [e.found, e.numerator, e.closedAt])).toEqual([['removed', 2, null]])
    }
    expect(await x.mrOrders(mr.id)).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    expect(await x.mark(ib.id)).toEqual({ cause: 'split', splitOn: TODAY })
    expect((await x.holds(ib.id)).map((h) => [h.reason, h.toDate])).toEqual([['owner', TODAY], ['owner', null]])
    expect(x.told.map((t) => [t.runId, t.what, t.event.found])).toEqual([[mr.id, 'pause', 'removed'], [vr.id, 'pause', 'removed'], [ib.id, 'pause', 'removed']])
    await x.pass()
    expect(x.told).toHaveLength(3)
  })

  test.each(['mr', 'vr'] as const)('%s: an MR run that had not answered gets gone', async (kind) => {
    const { x, run } = await oneRun(kind)
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pass()
    x.w.f.priceSplits.length = 0
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.closedBy])).toEqual([['recorded', 'gone']])
    expect(await x.status(run)).toEqual(['paused'])
    expect(x.told.map((t) => t.what)).toEqual(['pause', 'gone'])
  })

  test('an IB run that had not resumed counted the split too: its event becomes removed and it is told again', async () => {
    const { x, run } = await oneRun('ib')
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pass()
    x.w.f.priceSplits.length = 0
    await x.pass()
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.closedAt])).toEqual([['removed', null]])
    expect((await x.holds(run.id)).map((h) => h.reason)).toEqual(['owner'])
    expect(x.told.map((t) => [t.what, t.event.found])).toEqual([['pause', 'recorded'], ['pause', 'removed']])
  })

  test('the IB run whose calendar entry still stands gets due', async () => {
    const { x, run } = await oneRun('ib')
    x.w.due()
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pass()
    await x.resume(run.id)
    x.w.f.priceSplits.length = 0
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.closedAt])).toEqual([['due', null]])
    expect(await x.status(run)).toEqual(['paused'])
    expect(x.told.map((t) => [t.what, t.event.found])).toEqual([['pause', 'recorded'], ['pause', 'due']])
  })

  test.each(KINDS)('%s: entered again with another ratio, before the resume: the event follows', async (kind) => {
    const { x, run } = await oneRun(kind)
    await removedAfterAnswer(x, run)
    x.w.recorded(TODAY, 3, 1, 'owner')
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.numerator, e.closedAt])).toEqual([['recorded', 3, null]])
    expect(x.told.at(-1)!.ratioWas).toEqual({ numerator: 2, denominator: 1 })
    expect(x.told.at(-1)!.what).toBe('pause')
    expect(await x.status(run)).toEqual(['paused'])
  })

  test.each(KINDS)('%s: entered again with another ratio, after the resume: open again and paused', async (kind) => {
    const { x, run } = await oneRun(kind)
    await removedAfterAnswer(x, run)
    await x.resume(run.id)
    await x.pass()
    expect(await x.status(run)).toEqual(['active'])
    x.w.recorded(TODAY, 3, 1, 'owner')
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.found, e.numerator, e.closedAt])).toEqual([['recorded', 3, null]])
    expect(await x.status(run)).toEqual(['paused'])
    expect(x.told.at(-1)!.ratioWas).toEqual({ numerator: 2, denominator: 1 })
  })

  test('a jump that a stored price still shows stays open after its entry is dismissed', async () => {
    const { x, run } = await oneRun('vr')
    const entry = x.w.due(PREV)
    await x.pass()
    x.w.jump()
    await x.w.repos.splitCalendarRepo.dismiss(entry.id)
    await x.pass()
    expect((await x.events(run.id)).map((e) => [e.effectiveOn, e.found, e.closedAt])).toEqual([[TODAY, 'jump', null]])
    expect(x.told.map((t) => t.what)).toEqual(['pause'])
  })
})

/** The owner's split of TODAY, answered (MR, VR) or resumed (IB), then removed: the run is paused with `removed`. */
async function removedAfterAnswer(x: Awaited<ReturnType<typeof oneRun>>['x'], run: Awaited<ReturnType<typeof oneRun>>['run']): Promise<void> {
  x.w.recorded(TODAY, 2, 1, 'owner')
  await x.pass()
  if (run.strategy === 'ib') await x.resume(run.id)
  else {
    const ref = { id: run.id, strategy: run.strategy, ticker: 'TQQQ', status: 'paused' as const, pauseCause: 'split' as const, createdAt: run.createdAt }
    await answerSplit(x.w.repos, ref, { effectiveOn: TODAY, kind: 'edited', sharesAfter: 60, cashInLieuCents: 0, sharesBefore: 30 }, TODAY, 5)
  }
  x.w.f.priceSplits.length = 0
  await x.pass()
  expect((await x.events(run.id)).map((e) => e.found)).toEqual(['removed'])
}
