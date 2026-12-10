import { afterEach, beforeEach, describe, it, expect, spyOn, type Mock } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import type { PendingSplitRow } from '../src/domain/repo-types'
import { makeSplitRecorder } from '../src/market/splits'
import { cycleStartsOf } from '../src/wire/split-cycles'
import { ibRunInput } from './ib-day-fixture'
import { quietly, setup, SPLIT } from './split-recorder-fixture'

// today 2026-12-16: the tenth trading day before it is 2026-12-02
const NOW = Date.UTC(2026, 11, 16, 15, 0, 0)
const ev = (date: string, numerator = 2, denominator = 1): SplitEvent => ({ date, numerator, denominator })
const from = { from: '2026-10-01' }
const announces = (s: Awaited<ReturnType<typeof setup>>) => Object.fromEntries(s.told.map(([split], i) => [split.effectiveOn, s.contexts[i]!.announce]))
const row = (over: Partial<PendingSplitRow>): PendingSplitRow => ({
  ticker: 'AAA', effectiveOn: '2026-11-02', numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: NOW - 5 * 3_600_000, lastTriedAtMs: NOW - 3_600_000, ...over,
})

describe('makeSplitRecorder: which records are announced', () => {
  let log: Mock<typeof console.log>
  beforeEach(() => { log = spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { log.mockRestore() })

  it('a joined split on the oldest stored day runs the steps alone, with no notice, and is left out of older (152.2)', async () => {
    const s = await setup()
    s.provider.splits = [ev('2026-12-01'), SPLIT]

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 2, pending: 0 })

    expect(s.f.priceSplits.map((r) => r.effectiveOn)).toEqual(['2026-12-01', SPLIT.date])
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-12-01', SPLIT.date])
    expect(s.contexts).toMatchObject([{ alone: true, announce: false }, { alone: false, announce: true, older: [] }])
  })

  it('joined splits older than ten trading days are quiet, a recent one is announced', async () => {
    const s = await setup(from)
    s.provider.splits = [ev('2026-11-02'), ev('2026-12-03'), SPLIT]

    await s.record('AAA', [SPLIT])

    expect(announces(s)).toEqual({ '2026-11-02': false, '2026-12-03': true, [SPLIT.date]: true })
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-11-02', '2026-12-03', SPLIT.date])
    expect(s.cycles.reads).toBe(1)
  })

  it('a joined split in an IB run\'s latest cycle is announced', async () => {
    const s = await setup(from)
    s.cycles.starts = ['2026-11-01']
    s.provider.splits = [ev('2026-10-05'), ev('2026-11-02'), SPLIT]

    await s.record('AAA', [SPLIT])

    expect(announces(s)).toEqual({ '2026-10-05': false, '2026-11-02': true, [SPLIT.date]: true })
    expect(s.cycles.reads).toBe(1)
  })

  it('cycleStarts rejecting announces every member and logs one line', async () => {
    const s = await setup(from)
    s.cycles.fail = true
    s.provider.splits = [ev('2026-10-05'), ev('2026-11-02'), SPLIT]

    const { logged } = await quietly(() => s.record('AAA', [SPLIT]))

    expect(logged).toBe(1)
    expect(s.cycles.reads).toBe(1)
    expect(announces(s)).toEqual({ '2026-10-05': true, '2026-11-02': true, [SPLIT.date]: true })
  })

  it('the cycle starts are not read when no member needs them', async () => {
    const s = await setup(from)

    await s.record('AAA', [SPLIT])

    expect(s.cycles.reads).toBe(0)
  })

  it('the summary is on the newest reported member only, oldest first', async () => {
    const s = await setup(from)
    s.provider.splits = [ev('2026-10-05'), ev('2026-11-02', 1, 4), SPLIT]

    await s.record('AAA', [SPLIT])

    expect(s.contexts.map((c) => c.older)).toEqual([[], [], [
      { effectiveOn: '2026-10-05', numerator: 2, denominator: 1 },
      { effectiveOn: '2026-11-02', numerator: 1, denominator: 4 },
    ]])
    expect(s.contexts.map((c) => c.announce)).toEqual([false, false, true])
  })

  it('each quiet member logs one line', async () => {
    const s = await setup(from)
    s.provider.splits = [ev('2026-10-05'), SPLIT]
    await s.record('AAA', [SPLIT])
    expect(log.mock.calls.map((c) => c.join(' '))).toEqual([
      '[splits] AAA: recorded the split of 2026-10-05 quietly (older than ten trading days and before every IB run\'s current cycle)',
    ])
  })

  it('quiet: true reports are judged as joined ones', async () => {
    const s = await setup(from)

    await s.record('AAA', [ev('2026-11-02')], { quiet: true })
    await s.record('AAA', [ev('2026-12-10')], { quiet: true })

    expect(announces(s)).toEqual({ '2026-11-02': false, '2026-12-10': true })
  })

  it('a quiet record still runs the merge and after-split steps', async () => {
    const s = await setup(from)

    await s.record('AAA', [ev('2026-11-02')], { quiet: true })

    expect(s.told).toHaveLength(1)
    expect(s.contexts).toMatchObject([{ announce: false, refreshed: true, replacedOwner: false, older: [] }])
  })

  it('a split with no stored price before it and no owner row runs the steps alone, with no notice', async () => {
    const s = await setup(from)

    await s.record('AAA', [ev('2026-09-01')])

    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-09-01'])
    expect(s.contexts).toMatchObject([{ alone: true, announce: false }])
  })

  it('a replaced owner row is announced, quiet report or not', async () => {
    const s = await setup(from)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'AAA', effectiveOn: '2026-11-02', numerator: 2, denominator: 1 })

    await s.record('AAA', [ev('2026-11-02')], { quiet: true })

    expect(s.contexts).toMatchObject([{ replacedOwner: true, announce: true }])
  })

  it('a pending row first reported non-quiet and recorded by a quiet call is announced; one first reported quietly and recorded by a non-quiet call is judged as joined', async () => {
    const loud = await setup({ ...from, now: NOW })
    loud.f.pendingSplits.push(row({ quiet: false }))
    await loud.record('AAA', [ev('2026-11-02')], { quiet: true })
    expect(announces(loud)).toEqual({ '2026-11-02': true })

    const soft = await setup({ ...from, now: NOW })
    soft.f.pendingSplits.push(row({ quiet: true }))
    await soft.record('AAA', [ev('2026-11-02')], { quiet: false })
    expect(announces(soft)).toEqual({ '2026-11-02': false })
  })

  // today 2026-12-16: 2026-11-24 is the fifteenth trading day before it, well outside the ten that count as recent
  it('a split 15 trading days old dated on the IB run\'s latest cycle start is announced; one day before it, with no other reason, is quiet', async () => {
    const s = await setup(from)
    s.cycles.starts = ['2026-11-24']
    s.provider.splits = [ev('2026-11-23'), ev('2026-11-24'), SPLIT]

    await s.record('AAA', [SPLIT])

    expect(announces(s)).toEqual({ '2026-11-23': false, '2026-11-24': true, [SPLIT.date]: true })
  })

  it('a paused run counts like an active one', async () => {
    for (const status of ['active', 'paused'] as const) {
      const s = await setup(from)
      const runId = await s.f.repos.ibRunRepo.create(ibRunInput('AAA', 'Aa', '2026-11-24'))
      s.f.ib.cycles[0]!.startDate = '2026-11-24'
      await s.f.repos.ibRunRepo.updateStatus(runId, status, null)
      s.provider.splits = [ev('2026-11-23'), ev('2026-11-24'), SPLIT]
      const told: [string, boolean][] = []
      const record = makeSplitRecorder({
        fetchBars: s.fetchBars, repos: s.f.repos, today: () => s.today, cycleStarts: cycleStartsOf(s.f.repos),
        onRecorded: async (split, ctx) => { told.push([split.effectiveOn, ctx.announce]) },
      })

      await record('AAA', [SPLIT])

      expect(Object.fromEntries(told)).toEqual({ '2026-11-23': false, '2026-11-24': true, [SPLIT.date]: true })
    }
  })
})
