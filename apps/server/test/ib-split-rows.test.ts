import { describe, expect, it } from 'bun:test'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { openRunEvent } from '../src/wire/split-events'
import { confirmNoSplit, countSplit } from '../src/wire/run-resume'
import { quietConsole } from './split-events-fixture'
import { ibSplitWorld, PREV, TODAY, byOwner, enter, correct, markOf, expectStopped, expectGoing, type IbSplitWorld } from './ib-split-pause-fixture'
import { noHooks } from './no-hooks'

quietConsole()

describe('IB split pause, row by row', () => {
  it('row 17: recorded, written and voided', async () => {
    const s = await ibSplitWorld()
    await s.x.fixIb(s.run.id)
    s.record()
    const before = await s.books(s.run.id)
    await s.x.pass()
    await expectStopped(s, s.run.id, 'recorded')
    expect(await s.openHolds(s.run.id)).toEqual([expect.objectContaining(byOwner)])
    expect(await markOf(s, s.run.id)).toEqual({ cause: 'split', splitOn: TODAY })
    expect(await s.books(s.run.id)).toEqual(before)
    expect((await s.resume(s.run.id)).kind).toBe('resumed')
    await expectGoing(s, s.run.id)
    expect((await s.x.events(s.run.id)).map((e) => e.closedBy)).toEqual(['resumed'])
  })

  const answered = [
    ['row 18: pending', 'pending', (s: IbSplitWorld) => s.w.pending()],
    ['row 19: the due entry', 'due', (s: IbSplitWorld) => s.w.due()],
  ] as const
  for (const [name, found, arrange] of answered) {
    it(`${name}: Resume is refused; the split entered answers it and wakes the run`, async () => {
      const s = await ibSplitWorld()
      await s.x.fixIb(s.run.id)
      arrange(s)
      await s.x.pass()
      await expectStopped(s, s.run.id, found)
      expect(await s.openHolds(s.run.id)).toEqual([expect.objectContaining(byOwner)])
      expect(await markOf(s, s.run.id)).toEqual({ cause: 'split', splitOn: TODAY })
      expect(await s.resume(s.run.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { found } })
      expect((await enter(s, s.run.id)).status).toBe(201)
      await expectGoing(s, s.run.id)
      expect((await s.x.events(s.run.id)).map((e) => [e.effectiveOn, e.closedBy])).toEqual([[TODAY, 'answered']])
      await s.x.pass()
      await expectGoing(s, s.run.id)
    })

    it(`${name}: "no split" answers it, with its correction on the event's day`, async () => {
      const s = await ibSplitWorld()
      arrange(s)
      await s.x.pass()
      expect((await correct(s, s.run.id, { kind: 'none' })).status).toBe(201)
      expect(await s.corrections(s.run.id)).toEqual([['none', TODAY]])
      await expectGoing(s, s.run.id)
      await s.x.pass()
      await expectGoing(s, s.run.id)
    })
  }

  it('row 20: the jump, with a split-suspected hold that keeps both prices', async () => {
    const s = await ibSplitWorld()
    await s.x.fixIb(s.run.id)
    s.w.jump()
    await s.x.pass()
    await expectStopped(s, s.run.id, 'jump')
    expect(await s.openHolds(s.run.id)).toEqual([expect.objectContaining({ fromDate: TODAY, reason: 'split-suspected', ...s.jumpSeen })])
    expect(await markOf(s, s.run.id)).toEqual({ cause: 'split', splitOn: TODAY })
    expect(await s.resume(s.run.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { found: 'jump' } })
    expect((await enter(s, s.run.id)).status).toBe(201)
    await expectGoing(s, s.run.id)
  })

  it('row 21: missing closes stop this run only, and "no split" on their day answers', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await openRunEvent(s.deps, s.run, s.missing, s.x.tell)
    await expectStopped(s, s.run.id, 'missing', PREV)
    expect(await s.openHolds(s.run.id)).toEqual([expect.objectContaining({ fromDate: TODAY, reason: 'split-suspected', splitTrigger: 'missing' })])
    expect(await s.state(other.id)).toEqual(['active', null])
    expect(await s.resume(s.run.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered' })
    expect((await correct(s, s.run.id, { kind: 'none' })).status).toBe(201)
    expect(await s.corrections(s.run.id)).toEqual([['none', PREV]])
    await expectGoing(s, s.run.id)
  })

  it('row 22: entered on this run while it is active: not paused, one closed event and nothing open', async () => {
    const s = await ibSplitWorld()
    expect(await s.x.events(s.run.id)).toEqual([])
    expect((await enter(s, s.run.id)).status).toBe(201)
    expect(await s.state(s.run.id)).toEqual(['active', null])
    expect((await s.x.events(s.run.id)).map((e) => [e.effectiveOn, e.found, e.closedBy, e.was])).toEqual([[TODAY, 'recorded', 'answered', 'active']])
    expect(await s.w.repos.splitEventRepo.listOpen()).toEqual([])
    await s.x.pass()
    expect(await s.state(s.run.id)).toEqual(['active', null])
    expect(await s.openEvents(s.run.id)).toEqual([])
  })

  it('row 23: entered on another run: the sibling is paused as for a recorded split', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await s.x.fixIb(other.id)
    expect((await enter(s, s.run.id)).status).toBe(201)
    await expectStopped(s, other.id, 'recorded')
    expect(await s.openHolds(other.id)).toEqual([expect.objectContaining(byOwner)])
    expect(await markOf(s, other.id)).toEqual({ cause: 'split', splitOn: TODAY })
    expect(await s.state(s.run.id)).toEqual(['active', null])
  })

  it('row 25: amended: counted without an answer it is open again with the new ratio; answered by a correction, nothing', async () => {
    const s = await ibSplitWorld()
    const answering = await s.sibling()
    s.record()
    await s.x.pass()
    await s.resume(s.run.id)
    await correct(s, answering.id, { kind: 'split', effectiveOn: TODAY })
    await expectGoing(s, answering.id)
    s.w.f.priceSplits[0]!.numerator = 3
    await s.x.pass()
    await expectStopped(s, s.run.id, 'recorded')
    expect((await s.openEvents(s.run.id))[0]).toMatchObject({ numerator: 3, denominator: 1 })
    expect(await s.openHolds(s.run.id)).toEqual([expect.objectContaining(byOwner)])
    await expectGoing(s, answering.id)
  })

  /** "No split" to the pending split, then the provider records it. */
  async function deniedThenRecorded() {
    const s = await ibSplitWorld()
    s.w.pending()
    await s.x.pass()
    await correct(s, s.run.id, { kind: 'none' })
    s.w.f.pendingSplits.length = 0
    await s.x.fixIb(s.run.id)
    s.record()
    s.x.told.length = 0
    await s.x.pass()
    await s.x.pass()
    return s
  }

  it('row 26: a record after "no split" pauses once and refuses Resume until he counts it', async () => {
    const s = await deniedThenRecorded()
    await expectStopped(s, s.run.id, 'recorded')
    expect(await s.openHolds(s.run.id)).toEqual([expect.objectContaining(byOwner)])
    expect(s.x.told.map((t) => t.what)).toEqual(['pause'])
    expect(await s.resume(s.run.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { found: 'recorded' } })
    expect(await countSplit({ ...s.deps, splitHooks: noHooks }, s.run.id)).toEqual({ kind: 'counted', shares: 60 })
    expect((await s.resume(s.run.id)).kind).toBe('resumed')
    await expectGoing(s, s.run.id)
  })

  it('row 26: "No split, I am sure" resumes, and the same record again does nothing', async () => {
    const s = await deniedThenRecorded()
    expect((await confirmNoSplit({ ...s.deps, splitHooks: noHooks }, s.run.id)).kind).toBe('resumed')
    await expectGoing(s, s.run.id)
    s.record()
    await s.x.pass()
    await expectGoing(s, s.run.id)
  })

  it('row 26: in an ended cycle "Count the split" is refused, and books typed today answer the event', async () => {
    const s = await ibSplitWorld()
    await openRunEvent(s.deps, s.run, { ...s.missing, effectiveOn: PREV }, s.x.tell)
    await correct(s, s.run.id, { kind: 'none' })
    s.record(PREV)
    await s.x.pass()
    await expectStopped(s, s.run.id, 'recorded', PREV)
    s.w.f.ib.cycles.find((c) => c.runId === s.run.id)!.startDate = TODAY
    await expect(countSplit({ ...s.deps, splitHooks: noHooks }, s.run.id)).resolves.toEqual({ kind: 'refused', code: 'ib-cycle-closed' })
    expect((await correct(s, s.run.id, { kind: 'manual', effectiveOn: TODAY, shares: 60, avgPrice: '50.00' })).status).toBe(201)
    await expectGoing(s, s.run.id)
    await s.x.pass()
    await expectGoing(s, s.run.id)
  })

  it('a "no split" near but not on the recorded day: the recorded row applies, and "no split" stores one on the recorded day', async () => {
    const s = await ibSplitWorld()
    s.w.jump()
    await s.x.pass()
    s.record(PREV)
    await s.x.pass()
    await expectStopped(s, s.run.id, 'recorded', PREV)
    expect(await correct(s, s.run.id, { kind: 'none', effectiveOn: TODAY })).toEqual({ status: 422, body: { error: 'ib-none-not-hold' } })
    expect((await correct(s, s.run.id, { kind: 'none' })).status).toBe(201)
    expect(await s.corrections(s.run.id)).toEqual([['none', PREV]])
    await expectGoing(s, s.run.id)
    await s.x.pass()
    await expectGoing(s, s.run.id)
  })

  it('a run with no shares and the jump is answered by the split or "no split"', async () => {
    for (const answer of [(s: IbSplitWorld) => enter(s, s.run.id), (s: IbSplitWorld) => correct(s, s.run.id, { kind: 'none' })]) {
      const s = await ibSplitWorld({ shares: 0 })
      s.w.jump()
      await s.x.pass()
      await expectStopped(s, s.run.id, 'jump')
      expect((await answer(s)).status).toBe(201)
      await expectGoing(s, s.run.id)
    }
  })

  it('an answer on a run he paused himself closes the event and leaves it paused', async () => {
    const s = await ibSplitWorld()
    await s.req('PATCH', s.base(s.run.id), { status: 'paused' })
    s.w.jump()
    await s.x.pass()
    expect((await s.openHolds(s.run.id)).map((h) => h.reason)).toEqual(['owner', 'split-suspected'])
    expect((await correct(s, s.run.id, { kind: 'none' })).status).toBe(201)
    expect(await s.state(s.run.id)).toEqual(['paused', null])
    expect(await s.openEvents(s.run.id)).toEqual([])
    expect((await s.resume(s.run.id)).kind).toBe('resumed')
    await expectGoing(s, s.run.id)
  })

  it('a record resumes no paused run and sends it nothing', async () => {
    const s = await ibSplitWorld()
    s.w.jump()
    await s.x.pass()
    s.record()
    await makeIbAfterSplit({ repos: s.w.repos, allowedChatIds: ['42'], send: s.deps.send, lang: 'en', today: s.deps.today, now: s.deps.now })(
      { ticker: 'TQQQ', effectiveOn: TODAY })
    expect(await s.state(s.run.id)).toEqual(['paused', 'split'])
    expect(await s.openHolds(s.run.id)).toHaveLength(1)
    expect(await s.w.repos.ibDayPlanRepo.forDates(s.run.id, [TODAY])).toEqual([])
  })
})
