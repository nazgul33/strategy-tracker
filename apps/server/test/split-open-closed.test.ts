import { describe, expect, test } from 'bun:test'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { nyNowOf } from '../src/domain/ib/order-day'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { openSplitEvents } from '../src/wire/split-events'
import { KINDS, PREV, PREV2, TODAY, TOMORROW, splitWorld, type SplitWorld } from './split-open-fixture'
import { JUMP, tellWorld } from './split-tell-fixture'

const SOURCES = ['pending', 'due', 'jump', 'recorded'] as const
const seed = (w: SplitWorld, source: (typeof SOURCES)[number]) => w[source]()
const RESUMED = { closedAt: 5, closedBy: 'resumed' } as const
const GONE = { closedAt: 5, closedBy: 'gone' } as const
const ANSWERED = { closedAt: 5, closedBy: 'answered' } as const

describe.each(KINDS)('closed for a %s run', (kind) => {
  const start = async () => {
    const w = splitWorld()
    return { w, r: await w.run(kind) }
  }
  // "no split" as the strategy stores it
  const deny = (w: SplitWorld, id: number, day = TODAY) => {
    if (kind === 'ib') w.correction(id, 'none', day)
    else w.answer(id, { effectiveOn: day, kind: 'none', sharesAfter: null })
  }

  test('an event closed by resumed closes it', async () => {
    const { w, r } = await start()
    w.recorded()
    w.event(r.id, RESUMED)
    expect(await w.find(r)).toBeNull()
  })

  test('an event closed by answered closes nothing by itself', async () => {
    const { w, r } = await start()
    w.recorded()
    w.event(r.id, ANSWERED)
    expect(await w.find(r)).toMatchObject({ found: 'recorded' })
  })

  test('a "no split" closes what is not recorded', async () => {
    for (const source of ['pending', 'due', 'jump'] as const) {
      const { w, r } = await start()
      seed(w, source)
      deny(w, r.id, source === 'jump' ? TODAY : PREV)
      expect(await w.find(r)).toBeNull()
    }
  })

  test('once recorded it opens again with its question', async () => {
    const { w, r } = await start()
    deny(w, r.id)
    w.recorded()
    w.event(r.id, { found: 'due' })
    expect(await w.dto(r)).toMatchObject({ found: 'recorded', question: true })
  })

  test('a "no split" whose event was closed as recorded closes it for good, also when the same record comes again', async () => {
    const { w, r } = await start()
    deny(w, r.id)
    w.event(r.id, ANSWERED)
    w.recorded()
    expect(await w.find(r)).toBeNull()
    w.f.priceSplits.length = 0
    expect(await w.find(r)).toBeNull()
    w.recorded()
    expect(await w.find(r)).toBeNull()
  })

  test('a "no split" whose event closed as gone does not count for a record', async () => {
    const { w, r } = await start()
    deny(w, r.id)
    w.event(r.id, GONE)
    w.recorded()
    expect(await w.find(r)).toMatchObject({ found: 'recorded' })
  })

  test('a "no split" dated before splitPauseFrom always counts', async () => {
    const { w, r } = await start()
    w.recorded()
    deny(w, r.id)
    w.f.settings[SPLIT_PAUSE_FROM] = '2027-01-01'
    expect(await w.find(r)).toMatchObject({ found: 'recorded' })
    w.f.settings[SPLIT_PAUSE_FROM] = TOMORROW
    // IB: the split is before its bound. MR and VR are bounded by splitHoldFrom, and now the answer counts
    expect(await w.find(r)).toBeNull()
  })

  test('a "no split" today is not asked again by the closes of tomorrow', async () => {
    const { w, r } = await start()
    w.close(PREV, 1_201_000n)
    w.close(TODAY, 600_000n)
    expect(await w.find(r, TOMORROW)).toMatchObject({ effectiveOn: TODAY, found: 'jump' })
    deny(w, r.id)
    expect(await w.find(r, TOMORROW)).toBeNull()
  })

  test('the event closed as gone opens when the split is found again', async () => {
    const { w, r } = await start()
    w.event(r.id, { ...GONE, found: 'due' })
    w.due()
    expect(await w.find(r)).toMatchObject({ found: 'due' })
  })

  test('a removed split, entered again after the resume', async () => {
    for (const [ratio, open] of [[2, kind === 'ib'], [3, true]] as const) {
      const { w, r } = await start()
      if (kind !== 'ib') w.answer(r.id)
      w.event(r.id, { ...RESUMED, found: 'removed' })
      w.recorded(TODAY, ratio, 1, 'owner')
      expect((await w.find(r))?.found ?? null).toBe(open ? 'recorded' : null)
      if (open) expect((await w.dto(r))!.question).toBe(false)
    }
  })

  test('a removed split entered again while its event is open is a recorded one with nothing to answer', async () => {
    const { w, r } = await start()
    if (kind !== 'ib') w.answer(r.id)
    w.event(r.id, { found: 'removed' })
    w.recorded(TODAY, 2, 1, 'owner')
    expect(await w.dto(r)).toMatchObject({ found: 'recorded', question: false })
  })

  test('the question: true for missing, jump, due and pending, false for removed', async () => {
    for (const source of ['pending', 'due', 'jump'] as const) {
      const { w, r } = await start()
      seed(w, source)
      expect((await w.dto(r))!.question).toBe(true)
    }
    const missing = await start()
    missing.w.event(missing.r.id, { found: 'missing', numerator: null, denominator: null })
    expect((await missing.w.dto(missing.r))!.question).toBe(true)
    const removed = await start()
    removed.w.event(removed.r.id, { found: 'removed' })
    expect(await removed.w.dto(removed.r)).toEqual({ effectiveOn: TODAY, found: 'removed', numerator: 2, denominator: 1, seen: null, question: false })
  })

  test('nothing open, no dto', async () => {
    const { w, r } = await start()
    expect(await w.dto(r)).toBeNull()
  })

  test('the question of a recorded split', async () => {
    const { w, r } = await start()
    w.recorded()
    expect((await w.dto(r))!.question).toBe(kind !== 'ib')
    deny(w, r.id)
    expect((await w.dto(r))!.question).toBe(true)
  })
})

describe.each(['mr', 'vr'] as const)('the answer of a %s run', (kind) => {
  test('one with figures within three trading days closes pending, due, jump and recorded', async () => {
    for (const source of SOURCES) {
      for (const answerKind of ['edited', 'confirmed', 'auto'] as const) {
        const w = splitWorld()
        const r = await w.run(kind)
        seed(w, source)
        w.answer(r.id, { effectiveOn: PREV2, kind: answerKind })
        expect(await w.find(r)).toBeNull()
      }
    }
  })

  test('one further away closes nothing', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded()
    w.answer(r.id, { effectiveOn: '2027-02-03' })
    expect(await w.find(r)).toMatchObject({ found: 'recorded' })
  })

  test('another recorded ratio after a resume does not open it while the answer stands', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.answer(r.id)
    w.event(r.id, RESUMED)
    w.recorded(TODAY, 3, 1)
    expect(await w.find(r)).toBeNull()
  })
})

describe('the corrections of an IB run', () => {
  const start = async () => {
    const w = splitWorld()
    const r = await w.run('ib')
    w.recorded(PREV)
    return { w, r }
  }

  test.each(['split', 'manual'] as const)('a %s correction on or after the day closes it', async (kind) => {
    for (const day of [PREV, TODAY]) {
      const { w, r } = await start()
      w.correction(r.id, kind, day, 2, 1)
      expect(await w.find(r)).toBeNull()
    }
  })

  test('a cash one does not, nor a split one before the day', async () => {
    const { w, r } = await start()
    w.correction(r.id, 'cash', TODAY)
    w.correction(r.id, 'split', PREV2, 2, 1)
    expect(await w.find(r)).toMatchObject({ found: 'recorded' })
  })

  test('a "no split" of another day leaves a recorded split to count: no question', async () => {
    const { w, r } = await start()
    w.correction(r.id, 'none', TODAY)
    expect(await w.dto(r)).toMatchObject({ found: 'recorded', question: false })
  })

  test('another recorded ratio after a resume opens it', async () => {
    const { w, r } = await start()
    w.event(r.id, { ...RESUMED, effectiveOn: PREV })
    expect(await w.find(r)).toBeNull()
    w.f.priceSplits[0]!.numerator = 3
    expect(await w.find(r)).toMatchObject({ found: 'recorded', numerator: 3 })
  })
})

// Trading days from D: 02-01 (D), 02-03 (D+2), 02-04 (D+3), 02-08 (D+5). Findings within three trading days of the first are one split.
const [D, D1, D2, D3, D5] = ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', PREV2]
const JUMP_EVENT = { effectiveOn: D5, found: 'jump', numerator: null, denominator: null, seen: JUMP } as const

describe.each(KINDS)('the events of one split, for a %s run', (kind) => {
  const start = async () => {
    const w = splitWorld()
    return { w, r: await w.run(kind) }
  }

  test('a later finding brings no further event with it: the answered split stays closed, and the jump after it is open', async () => {
    const { w, r } = await start()
    w.recorded(D)
    w.recorded(D3, 3, 2)
    if (kind === 'ib') w.correction(r.id, 'split', D, 2, 1)
    else w.answer(r.id, { effectiveOn: D })
    w.event(r.id, { effectiveOn: D, ...ANSWERED })
    w.event(r.id, JUMP_EVENT)
    expect(await w.find(r)).toMatchObject({ effectiveOn: D5, found: 'jump' })
  })

  test('an event two trading days after the first finding belongs to it', async () => {
    const { w, r } = await start()
    w.recorded(D)
    w.event(r.id, { effectiveOn: D2, ...RESUMED })
    expect(await w.find(r)).toBeNull()
  })

  test.each([['later', D, D1], ['earlier', D1, D]])('an event whose split moved a day %s belongs to it', async (_way, was, is) => {
    const { w, r } = await start()
    w.recorded(is)
    w.event(r.id, { effectiveOn: was, ...RESUMED })
    expect(await w.find(r)).toBeNull()
  })

  test('two splits a week apart keep their own events', async () => {
    for (const [resumed, open] of [[D, D5], [D5, D]]) {
      const { w, r } = await start()
      w.recorded(D)
      w.recorded(D5, 3, 1)
      w.event(r.id, { effectiveOn: resumed!, numerator: resumed === D ? 2 : 3, ...RESUMED })
      expect(await w.find(r)).toMatchObject({ effectiveOn: open })
      w.event(r.id, { effectiveOn: open!, numerator: open === D ? 2 : 3, ...RESUMED })
      expect(await w.find(r)).toBeNull()
    }
  })
})

test('a "no split" with no date goes to the jump, not to the answered split before it', async () => {
  const x = tellWorld()
  const run = await x.run('ib')
  x.w.recorded(D)
  x.w.recorded(D3, 3, 2)
  x.w.correction(run.id, 'split', D, 2, 1)
  x.w.event(run.id, { effectiveOn: D, ...ANSWERED })
  x.w.jump()
  await x.open(run.id, JUMP_EVENT)
  await openSplitEvents(x.deps, 'TQQQ', async (_deps, _run, _event, _what, cancelled) => { cancelled?.turn?.done() })
  const stored = (await x.w.repos.ibRunRepo.get(run.id))!
  await addIbCorrection(stored, { kind: 'none' }, { repos: x.w.repos, now: nyNowOf(x.deps) })
  expect((await x.w.repos.ibCorrectionRepo.listForRun(run.id)).filter((c) => c.kind === 'none').map((c) => c.effectiveOn)).toEqual([D5])
  expect((await x.w.repos.splitEventRepo.listForRun(run.id)).filter((e) => e.closedAt === null)).toEqual([])
  expect((await x.runOf(run.id)).status).toBe('active')
})
