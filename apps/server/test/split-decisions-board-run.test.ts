import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import type { IbCorrectionRow, IbRunRow } from '../src/domain/ib/repo-types'
import { setup } from './split-decisions-fixture'

// An entry for TQQQ on Monday 2026-12-07 that no provider's split answers. The board is read on Friday 2026-12-11 (four trading days past the
// entry) unless a test says otherwise. A run's split or manual correction dated on the entry's day or up to three trading days after it answers
// the entry, as long as the run is active or paused.
const AFTER_FOUR = '2026-12-11' as ISODate

const runOf = (over: Partial<IbRunRow> = {}): IbRunRow => ({ id: 7, ticker: 'TQQQ', status: 'active', ...over } as IbRunRow)
const correction = (over: Partial<IbCorrectionRow> = {}): IbCorrectionRow => ({
  id: 1, runId: 7, kind: 'manual', effectiveOn: '2026-12-09' as ISODate, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null,
  note: null, createdAt: '2026-12-09 00:00:00', ...over,
})

async function board(o: { today?: ISODate; run?: Partial<IbRunRow>; c?: Partial<IbCorrectionRow> | null } = {}) {
  const t = setup({ today: o.today ?? AFTER_FOUR })
  await t.collected('TQQQ', '2026-12-01')
  const e = t.entry()
  if (o.run !== undefined || o.c !== undefined) t.ibRuns.push(runOf(o.run))
  if (o.c !== null && o.c !== undefined) t.ibCorrections.push(correction(o.c))
  const b = await t.load()
  return { b, state: b.entries.find((x) => x.row.id === e.id)?.state }
}

describe('an IB run answers the entry on the Settings list', () => {
  test('a manual correction two trading days after the entry gives state run and no not-seen item', async () => {
    const { b, state } = await board({ run: {}, c: { effectiveOn: '2026-12-09' as ISODate } })
    expect(state).toBe('run')
    expect(b.decisions).toEqual([])
  })

  test('the entry\'s own day and the third trading day after it count; the fourth does not', async () => {
    expect((await board({ run: {}, c: { effectiveOn: '2026-12-07' as ISODate } })).state).toBe('run')
    expect((await board({ run: {}, c: { effectiveOn: '2026-12-10' as ISODate } })).state).toBe('run')
    const four = await board({ run: {}, c: { effectiveOn: '2026-12-11' as ISODate } })
    expect(four.state).toBe('decision')
    expect(four.b.decisions).toMatchObject([{ kind: 'not-seen' }])
  })

  test('a correction before the entry\'s day does not', async () => {
    const before = await board({ run: {}, c: { effectiveOn: '2026-12-04' as ISODate } })
    expect(before.state).toBe('decision')
    expect(before.b.decisions).toMatchObject([{ kind: 'not-seen' }])
  })

  test('with no run, no correction or another ticker\'s run the item is open as before', async () => {
    for (const o of [{}, { run: {} }, { run: { ticker: 'SOXL' }, c: {} }]) {
      const r = await board(o)
      expect(r.state).toBe('decision')
      expect(r.b.decisions).toMatchObject([{ kind: 'not-seen' }])
    }
  })

  test('a split correction counts; a cash or none correction does not; a closed run does not', async () => {
    expect((await board({ run: {}, c: { kind: 'split', ratioNum: 2, ratioDen: 1 } })).state).toBe('run')
    for (const o of [{ run: {}, c: { kind: 'cash' as const } }, { run: {}, c: { kind: 'none' as const } }, { run: { status: 'closed' as const }, c: {} }]) {
      const r = await board(o)
      expect(r.state).toBe('decision')
      expect(r.b.decisions).toMatchObject([{ kind: 'not-seen' }])
    }
  })

  test('a paused run counts, and the run\'s ticker is compared by its normal form', async () => {
    expect((await board({ run: { status: 'paused', ticker: ' tqqq' }, c: {} })).state).toBe('run')
  })

  test('the entry\'s state order: dismissed and a recorded split come before run', async () => {
    const t = setup({ today: AFTER_FOUR })
    await t.collected('TQQQ', '2026-12-01')
    t.entry()
    t.entry({ effectiveOn: '2026-12-08' as ISODate, dismissedAt: t.clock.ms })
    t.ibRuns.push(runOf())
    t.ibCorrections.push(correction())
    expect((await t.load()).entries.map((x) => x.state)).toEqual(['run', 'dismissed'])
    t.provider('2026-12-07')
    expect((await t.load()).entries.map((x) => x.state)).toEqual(['recorded', 'dismissed'])
  })

  test('a run entry opens no not-seen item but a ratios-differ item still wins', async () => {
    const t = setup({ today: AFTER_FOUR })
    await t.collected('TQQQ', '2026-12-01')
    t.entry({ numerator: 3, denominator: 1 })
    t.provider('2026-12-07')
    t.ibRuns.push(runOf())
    t.ibCorrections.push(correction())
    const b = await t.load()
    expect(b.decisions).toMatchObject([{ kind: 'ratios-differ' }])
    expect(b.entries.map((x) => x.state)).toEqual(['decision'])
  })

  test('the corrections are read once per run of a tracked ticker, and only when the ticker has an entry', async () => {
    const t = setup({ today: AFTER_FOUR })
    await t.collected('TQQQ', '2026-12-01')
    const reads: number[] = []
    const inner = t.repos.ibCorrectionRepo.listForRun
    t.repos.ibCorrectionRepo.listForRun = async (id: number) => { reads.push(id); return inner(id) }
    t.ibRuns.push(runOf({ id: 7 }), runOf({ id: 8 }), runOf({ id: 9, ticker: 'SOXL' }))
    await t.load()
    expect(reads).toEqual([])
    t.entry()
    t.entry({ effectiveOn: '2026-12-08' as ISODate })
    await t.load()
    expect(reads).toEqual([7, 8])
  })
})
