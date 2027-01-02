import { describe, expect, spyOn, test } from 'bun:test'
import { confirmNoSplit, countSplit, resumeRun } from '../src/wire/run-resume'
import { SENT, resumeWorld, utc } from './run-resume-fixture'
import { PREV, TODAY, TOMORROW } from './split-open-fixture'

type World = ReturnType<typeof resumeWorld>

/** An IB run stopped by the record of today's 2-for-1 split after he had said "no split" of that day, holding 30 shares. */
async function denied(w: World) {
  w.recorded()
  const r = await w.stopped('ib')
  await w.repos.ibFillRepo.insert({ runId: r.id, side: 'buy', shares: 30, price: 1_000_000n, fee: 0, filledOn: '2027-01-05', source: 'manual', orderKind: null, orderPrice: null })
  w.correction(r.id, 'none', TODAY)
  return r
}

describe('resumeRun of an Infinite Buying run', () => {
  test('a recorded split resumes: the run counts it by itself', async () => {
    const w = resumeWorld()
    w.recorded()
    const r = await w.stopped('ib')
    expect(await resumeRun(w.deps, r.id)).toEqual({ kind: 'resumed', today: SENT })
    expect(await w.statusOf(r.id)).toEqual(['active', null])
    expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([['resumed', 'recorded']])
  })

  test('a split found as a jump and recorded since closes as recorded', async () => {
    const w = resumeWorld()
    w.recorded()
    const r = await w.stopped('ib', 'jump')
    expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
    expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([['resumed', 'recorded']])
    expect(await w.find(r)).toBeNull()
  })

  test.each(['pending', 'due', 'jump', 'missing'] as const)('%s is refused', async (found) => {
    const w = resumeWorld()
    if (found === 'pending') w.pending()
    if (found === 'due') w.due()
    const r = await w.stopped('ib', found)
    expect(await resumeRun(w.deps, r.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { found, question: true } })
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
    expect(w.f.ib.holds.map((h) => h.toDate)).toEqual([null])
    expect(w.calls).toEqual(['look TQQQ'])
  })

  test('a record after his "no split" of that day is refused', async () => {
    const w = resumeWorld()
    const r = await denied(w)
    expect(await resumeRun(w.deps, r.id)).toMatchObject({ kind: 'refused', split: { found: 'recorded', question: true } })
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
  })

  test.each([['15:45', TODAY], ['22:00', TOMORROW]])('the hold ends on the order day: at %s UTC on %s', async (time, day) => {
    const w = resumeWorld()
    w.recorded()
    const r = await w.stopped('ib')
    await resumeRun({ ...w.deps, now: () => utc(time) }, r.id)
    expect(w.f.ib.holds.map((h) => h.toDate)).toEqual([day])
  })

  test('a record counted by itself that has no event gets one, so that it does not stop the run again', async () => {
    const w = resumeWorld()
    const r = await w.ownPause('ib')
    w.recorded()
    expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
    expect(w.f.splitEvents.events.map((e) => [e.effectiveOn, e.closedBy, e.found, e.numerator])).toEqual([[TODAY, 'resumed', 'recorded', 2]])
    expect(await w.find(r)).toBeNull()
  })
})

describe('confirmNoSplit', () => {
  test('closes the event as recorded and resumes, and stores no correction', async () => {
    const w = resumeWorld()
    const r = await denied(w)
    expect(await confirmNoSplit(w.deps, r.id)).toEqual({ kind: 'resumed', today: SENT })
    expect(await w.statusOf(r.id)).toEqual(['active', null])
    expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([['resumed', 'recorded']])
    expect(w.f.ib.corrections.map((c) => c.kind)).toEqual(['none'])
    expect(w.f.ib.holds.map((h) => h.toDate)).toEqual([TODAY])
    expect(await w.find(r)).toBeNull()
  })

  test('says nothing about a split of another kind', async () => {
    const w = resumeWorld()
    const r = await w.stopped('ib', 'missing')
    expect(await confirmNoSplit(w.deps, r.id)).toMatchObject({ kind: 'refused', split: { found: 'missing' } })
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
  })

  test('with a second question it refuses and changes nothing', async () => {
    const w = resumeWorld()
    w.recorded('2027-02-01')
    const r = await w.stopped('ib', 'recorded', { effectiveOn: '2027-02-01' })
    w.correction(r.id, 'none', '2027-02-01')
    w.jump()
    expect(await confirmNoSplit(w.deps, r.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { found: 'jump', effectiveOn: TODAY } })
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
    expect(w.f.ib.holds.map((h) => h.toDate)).toEqual([null])
    expect(w.f.splitEvents.events.map((e) => [e.effectiveOn, e.closedBy])).toEqual([['2027-02-01', null]])
    expect(w.calls).toEqual(['look TQQQ'])
  })

  /** Records of 1 February and of today, each after a "no split" of its day; the run was stopped for the first. */
  async function deniedTwice(w: World) {
    w.recorded('2027-02-01')
    w.recorded()
    const r = await w.stopped('ib', 'recorded', { effectiveOn: '2027-02-01' })
    w.correction(r.id, 'none', '2027-02-01')
    w.correction(r.id, 'none', TODAY)
    return r
  }

  test('two denied records are confirmed one after the other, and the run is active only after the second', async () => {
    const w = resumeWorld()
    const r = await deniedTwice(w)
    const state = async () => ({
      run: await w.statusOf(r.id), holds: w.f.ib.holds.map((h) => h.toDate),
      events: w.f.splitEvents.events.map((e) => [e.effectiveOn, e.found, e.closedBy]),
    })
    expect(await confirmNoSplit(w.deps, r.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { found: 'recorded', effectiveOn: TODAY } })
    expect(await state()).toEqual({
      run: ['paused', 'split'], holds: [null], events: [['2027-02-01', 'recorded', 'resumed'], [TODAY, 'recorded', null]],
    })
    expect(await confirmNoSplit(w.deps, r.id)).toEqual({ kind: 'resumed', today: SENT })
    expect(await state()).toEqual({
      run: ['active', null], holds: [TODAY], events: [['2027-02-01', 'recorded', 'resumed'], [TODAY, 'recorded', 'resumed']],
    })
    expect(w.f.ib.corrections.map((c) => c.kind)).toEqual(['none', 'none'])
  })

  test('with the second counted after the first press, a stale press changes nothing', async () => {
    const w = resumeWorld()
    const r = await deniedTwice(w)
    await confirmNoSplit(w.deps, r.id)
    expect((await countSplit(w.deps, r.id)).kind).toBe('counted')
    expect(await confirmNoSplit(w.deps, r.id)).toMatchObject({ kind: 'refused', code: 'split-counted' })
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
  })

  test('pressed after "Count the split" it changes nothing and says how many shares the run counts', async () => {
    const w = resumeWorld()
    const r = await denied(w)
    await countSplit(w.deps, r.id)
    expect(await confirmNoSplit(w.deps, r.id)).toEqual({ kind: 'refused', code: 'split-counted', shares: 60 })
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
    expect(w.f.ib.holds.map((h) => h.toDate)).toEqual([null])
    expect(w.f.splitEvents.events.map((e) => [e.closedBy, e.found])).toEqual([[null, 'recorded']])
    expect(w.calls).toEqual(['look TQQQ'])
  })

  test('resumes again a run he paused after he had confirmed: the "no split" still stands', async () => {
    const w = resumeWorld()
    const r = await denied(w)
    await confirmNoSplit(w.deps, r.id)
    await w.repos.ibRunRepo.updateStatus(r.id, 'paused')
    expect((await confirmNoSplit(w.deps, r.id)).kind).toBe('resumed')
    expect(await w.statusOf(r.id)).toEqual(['active', null])
  })

  test('says nothing for an MR run', async () => {
    const w = resumeWorld()
    w.recorded()
    const r = await w.stopped('mr')
    expect((await confirmNoSplit(w.deps, r.id)).kind).toBe('refused')
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
  })
})

describe('a press of a page read before another press acts on no split it did not show', () => {
  /** Two denied records with both events open; every page was read while 1 February was asked. */
  async function twoOpen(w: World) {
    w.recorded('2027-02-01')
    w.recorded()
    const r = await w.stopped('ib', 'recorded', { effectiveOn: '2027-02-01' })
    w.event(r.id, { effectiveOn: TODAY })
    w.correction(r.id, 'none', '2027-02-01')
    w.correction(r.id, 'none', TODAY)
    return r
  }
  const stored = async (w: World, id: number) => ({
    run: await w.statusOf(id), holds: w.f.ib.holds.map((h) => h.toDate),
    events: w.f.splitEvents.events.map((e) => [e.effectiveOn, e.closedBy]),
    denied: w.f.ib.corrections.map((c) => c.effectiveOn),
  })
  const sends = (w: World) => w.calls.filter((c) => c.startsWith('sendToday'))

  test('"No split, I am sure" closes the shown split\'s event; the other stays open', async () => {
    const w = resumeWorld()
    const r = await twoOpen(w)
    expect(await confirmNoSplit(w.deps, r.id, '2027-02-01')).toMatchObject({ code: 'split-unanswered', split: { effectiveOn: TODAY } })
    expect((await stored(w, r.id)).events).toEqual([['2027-02-01', 'resumed'], [TODAY, null]])
  })

  test('"Count the split" removes the shown split\'s "no split"; the other stays', async () => {
    const w = resumeWorld()
    const r = await twoOpen(w)
    expect((await countSplit(w.deps, r.id, '2027-02-01')).kind).toBe('counted')
    expect((await stored(w, r.id)).denied).toEqual([TODAY])
  })

  test('a stale "I am sure" confirms nothing it never showed: nothing stored, paused, no orders', async () => {
    const w = resumeWorld()
    const r = await twoOpen(w)
    await confirmNoSplit(w.deps, r.id, '2027-02-01')
    const before = await stored(w, r.id)
    expect(await confirmNoSplit(w.deps, r.id, '2027-02-01')).toMatchObject({
      kind: 'refused', code: 'split-unanswered', split: { effectiveOn: TODAY, found: 'recorded' },
    })
    expect(await stored(w, r.id)).toEqual(before)
    expect(before.run).toEqual(['paused', 'split'])
    expect(sends(w)).toEqual([])
  })

  test('a stale "Count the split" removes no other "no split"', async () => {
    const w = resumeWorld()
    const r = await twoOpen(w)
    await confirmNoSplit(w.deps, r.id, '2027-02-01')
    const before = await stored(w, r.id)
    expect(await countSplit(w.deps, r.id, '2027-02-01')).toEqual({ kind: 'refused', code: 'split-not-held' })
    expect(await stored(w, r.id)).toEqual(before)
  })

  test('a stale "I am sure" after the shown split was counted confirms nothing', async () => {
    const w = resumeWorld()
    const r = await twoOpen(w)
    await countSplit(w.deps, r.id, '2027-02-01')
    const before = await stored(w, r.id)
    expect(await confirmNoSplit(w.deps, r.id, '2027-02-01')).toEqual({ kind: 'refused', code: 'split-not-held' })
    expect(await stored(w, r.id)).toEqual(before)
    expect(sends(w)).toEqual([])
  })

  test('with nothing left to ask, a "sure" whose own "no split" is gone does not resume', async () => {
    const w = resumeWorld()
    const r = await twoOpen(w)
    await countSplit(w.deps, r.id, '2027-02-01')
    await confirmNoSplit(w.deps, r.id, TODAY)
    await w.repos.ibRunRepo.updateStatus(r.id, 'paused')
    w.calls.length = 0
    expect(await confirmNoSplit(w.deps, r.id, '2027-02-01')).toMatchObject({ kind: 'refused', code: 'split-counted' })
    expect((await w.statusOf(r.id))[0]).toBe('paused')
    expect(sends(w)).toEqual([])
  })
})

describe('countSplit', () => {
  test('removes the "no split" and answers the new count; the run stays paused until he resumes', async () => {
    const w = resumeWorld()
    const r = await denied(w)
    expect(await countSplit(w.deps, r.id)).toEqual({ kind: 'counted', shares: 60 })
    expect(w.f.ib.corrections).toEqual([])
    expect(await w.statusOf(r.id)).toEqual(['paused', 'split'])
    expect(w.calls).toEqual([])
    expect((await resumeRun(w.deps, r.id)).kind).toBe('resumed')
    expect(await w.statusOf(r.id)).toEqual(['active', null])
  })

  test('is refused in an ended cycle', async () => {
    const w = resumeWorld()
    w.recorded(PREV)
    const r = await w.stopped('ib', 'recorded', { effectiveOn: PREV })
    w.correction(r.id, 'none', PREV)
    w.f.ib.cycles.push({ ...w.f.ib.cycles[0]!, id: 999, seq: 2, startDate: TODAY })
    expect(await countSplit(w.deps, r.id)).toEqual({ kind: 'refused', code: 'ib-cycle-closed' })
    expect(w.f.ib.corrections).toHaveLength(1)
  })

  test('pressed twice at once: one counts, the other says there is nothing to take back', async () => {
    const w = resumeWorld()
    const r = await denied(w)
    const answers = await Promise.all([countSplit(w.deps, r.id), countSplit(w.deps, r.id)])
    expect(answers).toContainEqual({ kind: 'counted', shares: 60 })
    expect(answers).toContainEqual({ kind: 'refused', code: 'split-not-held' })
  })

  test('a "no split" taken back between its two reads is split-not-held too', async () => {
    const w = resumeWorld()
    const r = await denied(w)
    const { listForRun } = w.repos.ibCorrectionRepo
    let reads = 0
    const ibCorrectionRepo = { ...w.repos.ibCorrectionRepo, listForRun: async (id: number) => (++reads === 1 ? listForRun(id) : []) }
    expect(await countSplit({ ...w.deps, repos: { ...w.repos, ibCorrectionRepo } }, r.id)).toEqual({ kind: 'refused', code: 'split-not-held' })
  })

  test('with no "no split" to take back it says so', async () => {
    const w = resumeWorld()
    w.recorded()
    const ib = await w.stopped('ib')
    const mr = await w.stopped('mr')
    expect(await countSplit(w.deps, ib.id)).toEqual({ kind: 'refused', code: 'split-not-held' })
    expect(await countSplit(w.deps, mr.id)).toEqual({ kind: 'refused', code: 'split-not-held' })
    expect(await countSplit(w.deps, 424242)).toEqual({ kind: 'not-found' })
  })
})

describe('a Resume always ends', () => {
  // Contrived: the record that speaks is not the first finding of its split, and the only event near it is more than three days after that first one.
  test('it ends, resumed, when the events near the record lie past the days of its split', async () => {
    const w = resumeWorld()
    const run = await w.run('ib')
    await w.repos.ibRunRepo.updateStatus(run.id, 'paused')
    w.pending('2027-02-01')
    w.recorded('2027-02-04')
    w.event(run.id, { effectiveOn: '2027-02-08' })
    const close = w.repos.splitEventRepo.close
    let closes = 0
    // Without an end the loop never yields to the test's time limit, so the fake ends it.
    w.repos.splitEventRepo.close = async (...args) => {
      if (++closes > 100) throw new Error('resume does not end')
      return close(...args)
    }
    expect(await resumeRun(w.deps, run.id)).toEqual({ kind: 'resumed', today: SENT })
    expect(await w.find(run)).toBeNull()
  })

  test('a split found again after every close ends it as a failed resume: still paused, and the next press resumes', async () => {
    const w = resumeWorld()
    w.recorded()
    const run = await w.stopped('ib')
    const close = w.repos.splitEventRepo.close
    let closes = 0
    // A close that stores nothing: the fault of the data or the code that the bound is for.
    w.repos.splitEventRepo.close = async () => {
      if (++closes > 100) throw new Error('resume does not end')
      return true
    }
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(resumeRun(w.deps, run.id)).rejects.toThrow('found again')
      expect(error.mock.calls).toEqual([['resume: a split is still open after the last round:', { runId: run.id, effectiveOn: TODAY, found: 'recorded', first: TODAY }]])
    } finally {
      error.mockRestore()
    }
    expect(closes).toBe(10)
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
    expect(w.calls).not.toContain(`sendToday ${run.id}`)
    w.repos.splitEventRepo.close = close
    expect(await resumeRun(w.deps, run.id)).toEqual({ kind: 'resumed', today: SENT })
  })
})
