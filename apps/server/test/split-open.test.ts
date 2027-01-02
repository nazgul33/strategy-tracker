import { describe, expect, test } from 'bun:test'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { liveRuns, openSplitFor, pauseRunOf } from '../src/domain/split-open'
import { KINDS, PREV, PREV2, PRICED_AT, TODAY, TOMORROW, splitWorld } from './split-open-fixture'

describe.each(KINDS)('finding the split of a %s run', (kind) => {
  const fromKey = kind === 'ib' ? SPLIT_PAUSE_FROM : SPLIT_HOLD_FROM

  test('a recorded split of today', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded()
    expect(await w.find(r)).toEqual({ effectiveOn: TODAY, found: 'recorded', numerator: 2, denominator: 1, recorded: true, source: 'provider', seen: null })
  })

  test('a split he entered on an IB run is a recorded one of the source owner', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded(TODAY, 2, 1, 'owner')
    expect(await w.find(r)).toMatchObject({ found: 'recorded', recorded: false, source: 'owner' })
  })

  test('a pending split', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.pending()
    expect(await w.find(r)).toEqual({ effectiveOn: TODAY, found: 'pending', numerator: 2, denominator: 1, recorded: false, source: 'pending', seen: null })
  })

  test('a due entry with no readable ratio', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.due(TODAY, null, null)
    expect(await w.find(r)).toMatchObject({ found: 'due', numerator: null, denominator: null, source: 'calendar' })
  })

  test('the jump', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.jump()
    expect(await w.find(r)).toEqual({
      effectiveOn: TODAY, found: 'jump', numerator: null, denominator: null, recorded: false, source: 'prices',
      seen: { before: 1_201_000n, beforeOn: PREV, after: 604_000n, afterOn: TODAY, afterAt: PRICED_AT, ratioNum: 2, ratioDen: 1 },
    })
  })

  test('the jump holds no run created today, nor a closed one', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.jump()
    expect(await w.find({ ...r, createdAt: '2027-02-10 14:00:00' })).toBeNull()
    expect(await w.find({ ...r, status: 'closed' })).toBeNull()
  })

  test('the oldest of two comes first, and the second after the first is closed', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded()
    w.due('2027-01-20', 3, 1)
    expect(await w.find(r)).toMatchObject({ effectiveOn: '2027-01-20', found: 'due', numerator: 3 })
    w.event(r.id, { effectiveOn: '2027-01-20', found: 'due', numerator: 3, closedAt: 5, closedBy: 'resumed' })
    expect(await w.find(r)).toMatchObject({ effectiveOn: TODAY, found: 'recorded' })
  })

  test('two findings within three trading days are one, the recorded one', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.due(PREV2, 3, 1)
    w.pending(PREV)
    w.recorded()
    w.jump()
    expect(await w.find(r)).toMatchObject({ effectiveOn: TODAY, found: 'recorded', numerator: 2 })
    w.event(r.id, { closedAt: 5, closedBy: 'resumed' })
    expect(await w.find(r)).toBeNull()
  })

  test('a split of tomorrow holds nothing', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded(TOMORROW)
    w.pending(TOMORROW)
    w.due(TOMORROW)
    expect(await w.find(r)).toBeNull()
  })

  test('a split before the day of the strategy\'s setting holds nothing', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded()
    w.pending()
    w.jump()
    w.f.settings[fromKey] = TOMORROW
    expect(await w.find(r)).toBeNull()
    w.f.settings[fromKey] = '2027-01-01'
    w.f.settings[kind === 'ib' ? SPLIT_HOLD_FROM : SPLIT_PAUSE_FROM] = TOMORROW
    expect(await w.find(r)).toMatchObject({ found: 'recorded' })
  })

  test('no stored setting holds nothing', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded()
    w.pending()
    w.due()
    w.jump()
    delete w.f.settings[SPLIT_HOLD_FROM]
    delete w.f.settings[SPLIT_PAUSE_FROM]
    expect(await w.find(r)).toBeNull()
  })

  test('a run ticker in another spelling finds the split', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.recorded()
    expect(await w.find({ ...r, ticker: ' tqqq' })).toMatchObject({ found: 'recorded' })
  })

  // a run that counted a split of PREV: IB by its cycle, MR and VR by an answer with figures
  const counted = async (answerKind: 'edited' | 'auto' = 'edited') => {
    const w = splitWorld()
    const r = await w.run(kind)
    if (kind !== 'ib') w.answer(r.id, { effectiveOn: PREV, kind: answerKind })
    return { w, r }
  }

  test('a split he removed that the run had counted', async () => {
    const { w, r } = await counted()
    w.event(r.id, { effectiveOn: PREV, closedAt: 5, closedBy: 'resumed' })
    expect(await w.find(r)).toEqual({ effectiveOn: PREV, found: 'removed', numerator: 2, denominator: 1, recorded: false, source: 'owner', seen: null })
  })

  test('the removal of a split whose event closed as gone is not found', async () => {
    const { w, r } = await counted()
    w.event(r.id, { effectiveOn: PREV, closedAt: 5, closedBy: 'gone' })
    expect(await w.find(r)).toBeNull()
  })

  test('a provider row near the day is no removal', async () => {
    const { w, r } = await counted()
    w.event(r.id, { effectiveOn: PREV, closedAt: 5, closedBy: 'resumed' })
    w.recorded(PREV2)
    expect(await w.find(r)).toBeNull()
  })

  test('its own open removed event holds it, and once resumed it is not found again', async () => {
    const { w, r } = await counted()
    const row = w.event(r.id, { effectiveOn: PREV, found: 'removed' })
    expect(await w.find(r)).toMatchObject({ effectiveOn: PREV, found: 'removed', numerator: 2, source: 'owner' })
    Object.assign(row, { closedAt: 5, closedBy: 'resumed' })
    expect(await w.find(r)).toBeNull()
  })

  test('its own open jump event holds it although no price shows it, with the prices it was found by', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    const seen = { before: 1_201_000n, beforeOn: PREV2, after: 604_000n, afterOn: PREV, afterAt: null, ratioNum: 2, ratioDen: 1 }
    w.event(r.id, { effectiveOn: PREV, found: 'jump', numerator: null, denominator: null, seen })
    w.jump()
    expect(await w.find(r)).toMatchObject({ effectiveOn: PREV, found: 'jump', numerator: null, source: 'prices', seen })
  })

  test('an open recorded, pending or due event holds nothing once its source is gone', async () => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.event(r.id, { found: 'pending' })
    expect(await w.find(r)).toBeNull()
  })
})

describe('what only one strategy has', () => {
  test('its own open missing event', async () => {
    const w = splitWorld()
    const r = await w.run('ib')
    w.event(r.id, { effectiveOn: PREV, found: 'missing', numerator: null, denominator: null })
    expect(await w.find(r)).toEqual({ effectiveOn: PREV, found: 'missing', numerator: null, denominator: null, recorded: false, source: 'prices', seen: null })
  })

  test('IB whose latest cycle began after the day counted nothing of a removed split', async () => {
    const w = splitWorld()
    const r = await w.run('ib')
    w.event(r.id, { effectiveOn: '2026-12-31', closedAt: 5, closedBy: 'answered' })
    expect(await w.find(r)).toBeNull()
  })

  test('MR with the answer "none" counted nothing of a removed split; with "auto" it did', async () => {
    for (const [answerKind, found] of [['none', null], ['auto', 'removed']] as const) {
      const w = splitWorld()
      const r = await w.run('mr')
      w.answer(r.id, { effectiveOn: PREV, kind: answerKind })
      w.event(r.id, { effectiveOn: PREV, closedAt: 5, closedBy: 'answered' })
      expect((await w.find(r))?.found ?? null).toBe(found)
    }
  })

  test.each(['pending', 'due'] as const)('IB takes a %s split that still stands over the removal', async (source) => {
    const w = splitWorld()
    const r = await w.run('ib')
    w.event(r.id, { effectiveOn: PREV, found: 'removed' })
    w[source](PREV)
    expect(await w.find(r)).toMatchObject({ found: source })
  })

  test.each([['pending', TODAY], ['pending', PREV], ['due', TODAY], ['due', PREV]] as const)(
    'IB: a %s split of %s that still stands is not closed by the resume of the record he removed, before and after its event is written',
    async (source, day) => {
      const w = splitWorld()
      const r = await w.run('ib')
      // the resumed record of TODAY; its row of price_splits is gone
      w.event(r.id, { closedAt: 5, closedBy: 'resumed' })
      w[source](day)
      expect(await w.find(r)).toMatchObject({ effectiveOn: day, found: source })
      await w.repos.splitEventRepo.open({
        runId: r.id, effectiveOn: day, found: source, numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 10,
      })
      expect(await w.find(r)).toMatchObject({ effectiveOn: day, found: source })
      await w.repos.splitEventRepo.close(r.id, day, { closedBy: 'resumed', at: 20 })
      expect(await w.find(r)).toBeNull()
    })

  test.each(['mr', 'vr'] as const)('%s keeps the removal while its answer stands, and takes the entry that still stands without one', async (kind) => {
    const w = splitWorld()
    const r = await w.run(kind)
    w.event(r.id, { effectiveOn: PREV, found: 'removed' })
    w.due(PREV)
    w.answer(r.id, { effectiveOn: PREV })
    expect(await w.find(r)).toMatchObject({ found: 'removed' })
    w.f.runSplits.answers.length = 0
    expect(await w.find(r)).toMatchObject({ found: 'due' })
  })

  test('the read answers the run\'s events, the answers and the ticker\'s recorded splits', async () => {
    const w = splitWorld()
    const r = await w.run('mr')
    w.recorded()
    w.answer(r.id, { effectiveOn: '2027-01-08' })
    w.event(r.id, { effectiveOn: '2027-01-08', closedAt: 5, closedBy: 'answered' })
    const read = await openSplitFor(w.repos, r, TODAY)
    expect([read.events.length, read.answers.length, read.splits.length]).toEqual([1, 1, 1])
  })

  test('the runs: every active or paused one of every strategy, or those of a ticker in any spelling', async () => {
    const w = splitWorld()
    const mr = await w.run('mr')
    const vr = await w.run('vr')
    const ib = await w.run('ib')
    const other = await w.run('mr', 0, 'SOXL')
    w.f.runs.find((r) => r.id === other.id)!.status = 'closed'
    expect((await liveRuns(w.repos)).map((r) => [r.id, r.strategy, r.name])).toEqual([[mr.id, 'mr', 'mr-TQQQ'], [vr.id, 'vr', 'vr-TQQQ'], [ib.id, 'ib', 'ib-TQQQ']])
    expect((await liveRuns(w.repos, ' tqqq')).length).toBe(3)
    expect(await liveRuns(w.repos, 'SOXL')).toEqual([])
    expect(await pauseRunOf(w.repos, other.id)).toEqual({
      id: other.id, strategy: 'mr', name: 'mr-SOXL', ticker: 'SOXL', status: 'closed', createdAt: other.createdAt, pauseCause: null,
    })
    expect(await pauseRunOf(w.repos, 999_999)).toBeNull()
  })
})
