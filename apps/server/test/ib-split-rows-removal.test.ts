import { describe, expect, it, spyOn } from 'bun:test'
import * as splitOpen from '../src/domain/split-open'
import { openRunEvent, openSplitEvents } from '../src/wire/split-events'
import { quietConsole } from './split-events-fixture'
import { ibSplitWorld, TODAY, byOwner, enter, correct, remove, takeBack, expectStopped, expectGoing, type IbSplitWorld } from './ib-split-pause-fixture'

quietConsole()

describe('IB split pause: a removed split and one entered again', () => {
  it('row 24: removed on this run it is gone and he is not paused; a sibling that resumed is paused again as "removed"', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await enter(s, s.run.id)
    expect((await s.resume(other.id)).kind).toBe('resumed')
    await takeBack(s, s.run.id)
    const counted = (await s.books(other.id)).shares
    expect((await remove(s, s.run.id)).status).toBe(204)
    expect(await s.state(s.run.id)).toEqual(['active', null])
    expect((await s.x.events(s.run.id)).map((e) => e.closedBy)).toEqual(['gone'])
    expect([counted, (await s.books(other.id)).shares]).toEqual([60, 30])
    await expectStopped(s, other.id, 'removed')
    expect(await s.openHolds(other.id)).toEqual([expect.objectContaining(byOwner)])
    expect((await s.resume(other.id)).kind).toBe('resumed')
    await expectGoing(s, other.id)
  })

  it('row 24: with the due entry still open the sibling gets "due" and its question', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await enter(s, s.run.id)
    await s.resume(other.id)
    await takeBack(s, s.run.id)
    s.w.due()
    await remove(s, s.run.id)
    await expectStopped(s, other.id, 'due')
    expect(await s.resume(other.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered' })
  })

  const standing = [['due', (s: IbSplitWorld) => s.w.due()], ['pending', (s: IbSplitWorld) => s.w.pending()]] as const
  for (const [found, arrange] of standing) {
    it(`a removal with the ${found} split still standing says in its reply that this run is paused for it`, async () => {
      const s = await ibSplitWorld()
      await enter(s, s.run.id)
      await takeBack(s, s.run.id)
      arrange(s)
      expect(await remove(s, s.run.id)).toEqual({
        status: 200, body: { paused: { effectiveOn: TODAY, found, numerator: 2, denominator: 1, seen: null, question: true } },
      })
      await expectStopped(s, s.run.id, found)
    })
  }

  /** The run entered the split of TODAY and took its answer back: removing the split is what comes next. */
  async function entered() {
    const s = await ibSplitWorld()
    await enter(s, s.run.id)
    await takeBack(s, s.run.id)
    return s
  }

  it('the reply names the standing split of the removed day when an older split is open too', async () => {
    const s = await entered()
    await openRunEvent(s.deps, s.run, { ...s.missing, effectiveOn: '2027-02-02' }, s.x.tell)
    s.w.due()
    expect(await remove(s, s.run.id)).toMatchObject({ status: 200, body: { paused: { effectiveOn: TODAY, found: 'due' } } })
    expect(await s.state(s.run.id)).toEqual(['paused', 'split'])
  })

  it('a price jump that still stands after a removal is named in the reply', async () => {
    const s = await entered()
    s.w.jump()
    expect(await remove(s, s.run.id)).toMatchObject({ status: 200, body: { paused: { effectiveOn: TODAY, found: 'jump', question: true } } })
    await expectStopped(s, s.run.id, 'jump')
  })

  it('a failed read of what still stands answers 204, the split being removed, and is logged', async () => {
    const s = await entered()
    s.w.due()
    const read = spyOn(splitOpen, 'openSplitDto').mockRejectedValue(new Error('db down'))
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await remove(s, s.run.id)).status).toBe(204)
      expect(errors.mock.calls.map((c) => c[0])).toContain('ib split removed: reading what still stands failed:')
    } finally {
      read.mockRestore()
      errors.mockRestore()
    }
    await expectStopped(s, s.run.id, 'due')
  })

  it('row 24: a sibling that answered the split blocks the removal, and nothing changes', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await enter(s, s.run.id)
    expect((await correct(s, other.id, { kind: 'split', effectiveOn: TODAY })).status).toBe(201)
    await takeBack(s, s.run.id)
    const events = [await s.x.events(s.run.id), await s.x.events(other.id)]
    expect(await remove(s, s.run.id)).toEqual({ status: 422, body: { error: 'ib-split-answered' } })
    expect([await s.x.events(s.run.id), await s.x.events(other.id)]).toEqual(events)
  })

  it('the pause write of the other run fails on a removal: it plans nothing, and the next openSplitEvents pauses it', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await enter(s, s.run.id)
    await s.resume(other.id)
    await takeBack(s, s.run.id)
    const events = s.w.f.splitEvents.splitEventRepo
    const open = events.open
    events.open = async (w) => { if (w.runId === other.id) throw new Error('db down'); return open(w) }
    s.sent.length = 0
    expect((await remove(s, s.run.id)).status).toBe(204)
    expect(await s.state(other.id)).toEqual(['active', null])
    expect(s.sent).toEqual([])
    expect(await s.w.repos.ibDayPlanRepo.forDates(other.id, [TODAY])).toEqual([])
    events.open = open
    await openSplitEvents(s.deps, 'TQQQ', s.x.tell)
    await expectStopped(s, other.id, 'removed')
  })

  it('entered again with another ratio before the sibling resumed: its event takes the new ratio', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await enter(s, s.run.id)
    await takeBack(s, s.run.id)
    await remove(s, s.run.id)
    expect((await enter(s, s.run.id, { effectiveOn: TODAY, ratioNum: 3, ratioDen: 1 })).status).toBe(201)
    await expectStopped(s, other.id, 'recorded')
    expect((await s.openEvents(other.id))[0]).toMatchObject({ numerator: 3, denominator: 1 })
    expect((await s.openHolds(other.id)).length).toBe(1)
  })

  it('entered again with another ratio after the sibling resumed: it is paused for the new ratio', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await enter(s, s.run.id)
    await s.resume(other.id)
    await takeBack(s, s.run.id)
    await remove(s, s.run.id)
    await s.resume(other.id)
    await enter(s, s.run.id, { effectiveOn: TODAY, ratioNum: 3, ratioDen: 1 })
    await expectStopped(s, other.id, 'recorded')
    expect((await s.openEvents(other.id))[0]).toMatchObject({ numerator: 3, denominator: 1 })
  })

  it('the run that entered, removed and entered the split again is not paused by its own answer', async () => {
    const s = await ibSplitWorld()
    await enter(s, s.run.id)
    await takeBack(s, s.run.id)
    await remove(s, s.run.id)
    await enter(s, s.run.id)
    await s.x.pass()
    await expectGoing(s, s.run.id)
  })

  it('a removal leaves another split of the run, two weeks earlier, as it was', async () => {
    const s = await ibSplitWorld()
    s.record('2027-01-20', 3, 1)
    await s.x.pass()
    await s.resume(s.run.id)
    await enter(s, s.run.id)
    await takeBack(s, s.run.id)
    await remove(s, s.run.id)
    expect((await s.x.events(s.run.id)).map((e) => [e.effectiveOn, e.closedBy])).toEqual([['2027-01-20', 'resumed'], [TODAY, 'gone']])
  })
})
