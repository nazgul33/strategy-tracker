import { describe, expect, test } from 'bun:test'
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
    expect(w.f.ib.runs[0]!.holdReason).toBeNull()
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
    expect(w.f.ib.runs[0]!.holdReason).toBe('split-suspected')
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
      run: await w.statusOf(r.id), reason: w.f.ib.runs[0]!.holdReason, holds: w.f.ib.holds.map((h) => h.toDate),
      events: w.f.splitEvents.events.map((e) => [e.effectiveOn, e.found, e.closedBy]),
    })
    expect(await confirmNoSplit(w.deps, r.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { found: 'recorded', effectiveOn: TODAY } })
    expect(await state()).toEqual({
      run: ['paused', 'split'], reason: 'split-suspected', holds: [null], events: [['2027-02-01', 'recorded', 'resumed'], [TODAY, 'recorded', null]],
    })
    expect(await confirmNoSplit(w.deps, r.id)).toEqual({ kind: 'resumed', today: SENT })
    expect(await state()).toEqual({
      run: ['active', null], reason: null, holds: [TODAY], events: [['2027-02-01', 'recorded', 'resumed'], [TODAY, 'recorded', 'resumed']],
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
    await w.repos.ibRunRepo.updateStatus(r.id, 'paused', null)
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
