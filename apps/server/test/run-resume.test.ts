import { describe, expect, spyOn, test } from 'bun:test'
import { httpPauseDeps } from '../src/http/pause-deps'
import { lateSplitHooks, resumeRun, type ResumeAnswer } from '../src/wire/run-resume'
import { makeDeps, makeFakes } from './http-fakes'
import { SENT, resumeWorld } from './run-resume-fixture'
import { KINDS, PREV, TODAY } from './split-open-fixture'

const ASKED = {
  kind: 'refused', code: 'split-unanswered',
  split: { effectiveOn: TODAY, found: 'recorded', numerator: 2, denominator: 1, seen: null, question: true },
} satisfies ResumeAnswer

describe('resumeRun', () => {
  test.each(KINDS)('resumes a %s run he paused himself and sends today\'s orders: the look before, the send after', async (kind) => {
    const w = resumeWorld()
    const r = await w.ownPause(kind)
    expect(await resumeRun(w.deps, r.id)).toEqual({ kind: 'resumed', today: SENT })
    expect(await w.statusOf(r.id)).toEqual(['active', null])
    expect(w.calls).toEqual(['look TQQQ', `sendToday ${r.id}`])
    expect(w.f.splitEvents.events).toEqual([])
    if (kind === 'ib') expect(w.f.ib.holds.map((h) => h.toDate)).toEqual([TODAY])
  })

  test.each(['mr', 'vr'] as const)('refuses a %s run while the question is open', async (kind) => {
    const w = resumeWorld()
    w.recorded()
    const r = await w.stopped(kind)
    expect(await resumeRun(w.deps, r.id)).toEqual(ASKED)
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
    expect(w.f.splitEvents.events[0]!.closedAt).toBeNull()
    expect(w.calls).toEqual(['look TQQQ'])
  })

  test.each([['mr', 'edited'], ['vr', 'confirmed'], ['mr', 'auto'], ['vr', 'auto']] as const)(
    'allows a %s run whose %s answer stands', async (kind, answered) => {
      const w = resumeWorld()
      w.recorded()
      const r = await w.stopped(kind)
      w.answer(r.id, { kind: answered })
      expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
      expect(await w.statusOf(r.id)).toEqual(['active', null])
      expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([['resumed', 'recorded']])
    })

  test.each(KINDS)('allows removed for a %s run', async (kind) => {
    const w = resumeWorld()
    const r = await w.stopped(kind, 'removed')
    expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
    expect(await w.statusOf(r.id)).toEqual(['active', null])
    expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([['resumed', 'removed']])
    expect(await w.find(r)).toBeNull()
  })

  test('a split with nothing to answer does not hide a later one', async () => {
    const w = resumeWorld()
    w.recorded()
    const r = await w.stopped('mr', 'removed', { effectiveOn: '2027-02-01' })
    expect(await resumeRun(w.deps, r.id)).toEqual(ASKED)
    expect(w.f.splitEvents.events[0]!.closedAt).toBeNull()
  })

  test.each([['mr', 'due'], ['mr', 'pending'], ['vr', 'pending'], ['ib', 'pending']] as const)(
    'closes as gone a %s run\'s %s event that nothing is found for any more, so its record stops the run again', async (kind, found) => {
      const w = resumeWorld()
      const r = await w.stopped(kind, found)
      expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
      expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([['gone', found]])
      expect(await w.statusOf(r.id)).toEqual(['active', null])
      expect(await w.find(r)).toBeNull()
      // The split is recorded after all.
      w.recorded()
      expect(await w.find(r)).toMatchObject({ found: 'recorded', effectiveOn: TODAY })
    })

  test('closes it as answered where an answer with figures stands: a removal of the record is still found', async () => {
    const w = resumeWorld()
    // The record of the event is removed already.
    const r = await w.stopped('mr')
    w.answer(r.id)
    expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
    expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([['answered', 'recorded']])
    expect(await w.find(r)).toMatchObject({ found: 'removed', effectiveOn: TODAY })
  })

  test.each([['mr', 'due'], ['ib', 'pending']] as const)(
    'an event of a %s run that only his "no split" closes opens again on a record', async (kind, found) => {
      const w = resumeWorld()
      const r = await w.stopped(kind, found)
      if (kind === 'ib') w.correction(r.id, 'none', TODAY)
      else w.answer(r.id, { kind: 'none', sharesAfter: null })
      expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
      expect(await w.find(r)).toBeNull()
      w.recorded()
      expect(await w.find(r)).toMatchObject({ found: 'recorded', effectiveOn: TODAY })
    })

  test('pressed twice: the second answer is active, and nothing is sent again', async () => {
    const w = resumeWorld()
    const r = await w.ownPause('mr')
    await resumeRun(w.deps, r.id)
    w.calls.length = 0
    expect(await resumeRun(w.deps, r.id)).toEqual({ kind: 'active' })
    expect(w.calls).toEqual([])
  })

  test('refuses a closed run, and does not know an unknown one', async () => {
    const w = resumeWorld()
    const r = await w.run('mr')
    await w.repos.runRepo.updateStatus(r.id, 'closed')
    expect(await resumeRun(w.deps, r.id)).toEqual({ kind: 'closed' })
    expect(await resumeRun(w.deps, 424242)).toEqual({ kind: 'not-found' })
    expect(await w.statusOf(r.id)).toEqual(['closed', null])
    expect(w.calls).toEqual([])
  })

  test('a failing look does not stop a resume', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const w = resumeWorld({ look: async () => { throw new Error('no prices') } })
      const r = await w.ownPause('mr')
      expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
      expect(await w.statusOf(r.id)).toEqual(['active', null])
      expect(errors).toHaveBeenCalledTimes(1)
    } finally {
      errors.mockRestore()
    }
  })

  test('a failing send leaves the run resumed', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const w = resumeWorld({ sendToday: async () => { throw new Error('telegram') } })
      const r = await w.ownPause('mr')
      expect(await resumeRun(w.deps, r.id)).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'failed' } })
      expect(await w.statusOf(r.id)).toEqual(['active', null])
    } finally {
      errors.mockRestore()
    }
  })

  test('a look that finds a jump makes the resume refuse', async () => {
    const w = resumeWorld({ look: async () => w.jump() })
    const r = await w.ownPause('mr')
    expect(await resumeRun(w.deps, r.id)).toMatchObject({ kind: 'refused', split: { found: 'jump', effectiveOn: TODAY, question: true } })
    expect(await w.statusOf(r.id)).toEqual(['paused', null])
  })

  test('without hooks it resumes and says off', async () => {
    const w = resumeWorld()
    const r = await w.ownPause('vr')
    expect(await resumeRun({ ...w.deps, splitHooks: undefined }, r.id)).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'off' } })
    expect(await w.statusOf(r.id)).toEqual(['active', null])
  })

  test('an answered split of an earlier day leaves nothing open behind', async () => {
    const w = resumeWorld()
    w.recorded(PREV)
    const r = await w.ownPause('mr')
    w.answer(r.id, { effectiveOn: PREV })
    expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
    expect(await w.find(r)).toBeNull()
    expect(w.f.splitEvents.events).toEqual([])
  })
})

describe('the hooks', () => {
  test('a call made before they are ready waits for them', async () => {
    const late = lateSplitHooks()
    const calls: string[] = []
    const look = late.hooks.look('TQQQ')
    const sent = late.hooks.sendToday(7)
    expect(calls).toEqual([])
    late.ready({ look: async (t) => { calls.push(t) }, sendToday: async (id) => { calls.push(String(id)); return SENT } })
    await look
    expect(await sent).toEqual(SENT)
    expect(calls).toEqual(['TQQQ', '7'])
  })

  test('the routes resume with the app\'s repositories, clock, live language and hooks', () => {
    const http = makeDeps(makeFakes())
    const splitHooks = lateSplitHooks().hooks
    const deps = httpPauseDeps({ ...http, splitHooks })
    expect(deps.repos).toBe(http.repos)
    expect([deps.today, deps.send, deps.lang]).toEqual([http.today, http.send, http.live.lang])
    expect(deps.splitHooks).toBe(splitHooks)
    expect(httpPauseDeps(http).splitHooks).toBeUndefined()
  })
})
