import { afterEach, beforeEach, describe, it, expect, spyOn, type Mock } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import type { PendingSplitRow } from '../src/domain/repo-types'
import { recentFromDay } from '../src/market/split-group'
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

  it('joined splits older than ten trading days are quiet, a recent one is announced; the summary of the quiet ones is on the newest reported member only, oldest first', async () => {
    const s = await setup(from)
    s.provider.splits = [ev('2026-10-05'), ev('2026-11-02', 1, 4), ev('2026-12-03'), SPLIT]

    await s.record('AAA', [SPLIT])

    expect(announces(s)).toEqual({ '2026-10-05': false, '2026-11-02': false, '2026-12-03': true, [SPLIT.date]: true })
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-10-05', '2026-11-02', '2026-12-03', SPLIT.date])
    expect(s.contexts.map((c) => c.older)).toEqual([[], [], [], [
      { effectiveOn: '2026-10-05', numerator: 2, denominator: 1 },
      { effectiveOn: '2026-11-02', numerator: 1, denominator: 4 },
    ]])
    expect(s.cycles.reads).toBe(1)
  })

  it('the first recent day is the tenth trading day before today, holidays not counted', () => {
    // 2026-11-26 is Thanksgiving, so the tenth trading day before 2026-12-04 is 11-19 and not 11-20
    expect(recentFromDay('2026-12-04')).toBe('2026-11-19')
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

  it('quiet: true reports are judged as joined ones, and a quiet record still runs the merge and after-split steps', async () => {
    const s = await setup(from)

    await s.record('AAA', [ev('2026-11-02')], { quiet: true })
    await s.record('AAA', [ev('2026-12-10')], { quiet: true })

    expect(announces(s)).toEqual({ '2026-11-02': false, '2026-12-10': true })
    expect(s.contexts[0]).toMatchObject({ announce: false, refreshed: true, replacedOwner: false, older: [] })
  })

  it('a replaced owner row is announced, quiet report or not', async () => {
    const s = await setup(from)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'AAA', effectiveOn: '2026-11-02', numerator: 2, denominator: 1 })

    await s.record('AAA', [ev('2026-11-02')], { quiet: true })

    expect(s.contexts).toMatchObject([{ replacedOwner: true, announce: true }])
    expect(s.cycles.reads).toBe(0) // no member needs the cycle starts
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
})

describe('makeSplitRecorder: a split recorded alone', () => {
  let log: Mock<typeof console.log>
  beforeEach(() => { log = spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { log.mockRestore() })
  const lines = () => log.mock.calls.map((c) => c.join(' '))
  const aloneFrom = { from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' } // no stored price before the split day

  it('it is left out of older and logs its own line, also when nothing of the group is announced', async () => {
    const s = await setup(from)
    s.provider.splits = [ev('2026-09-01'), ev('2026-10-05'), SPLIT] // the first is dated before the oldest stored day

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 3, pending: 0 })

    expect(s.contexts.map((c) => [c.alone, c.announce])).toEqual([[true, false], [false, false], [false, true]])
    expect(s.contexts.map((c) => c.older)).toEqual([[], [], [{ effectiveOn: '2026-10-05', numerator: 2, denominator: 1 }]])
    expect(lines()).toEqual([
      '[splits] AAA: recorded the split of 2026-09-01 with no stored price before it; no notice',
      '[splits] AAA: recorded the split of 2026-10-05 quietly (older than ten trading days and before every IB run\'s current cycle)',
    ])

    const quiet = await setup(from)
    quiet.provider.splits = [ev('2026-09-01'), ev('2026-10-05')]
    await quiet.record('AAA', [ev('2026-10-05')], { quiet: true })
    expect(quiet.contexts.map((c) => [c.alone, c.announce, c.older])).toEqual([[true, false, []], [false, false, []]])
  })

  it('an alone split that an IB run\'s cycle assumes is announced (refreshed false); one before every cycle stays silent with its log line', async () => {
    const assumed = await setup(aloneFrom)
    assumed.cycles.starts = ['2026-12-10', '2026-12-16']

    await assumed.record('AAA', [SPLIT])

    expect(assumed.cycles.reads).toBe(1)
    expect(assumed.contexts).toEqual([{ replacedOwner: false, refreshed: false, announce: true, alone: true, older: [], amendedFrom: null }])
    expect(log.mock.calls).toEqual([])

    const before = await setup(aloneFrom)
    before.cycles.starts = ['2026-12-16']

    await before.record('AAA', [SPLIT])

    expect(before.cycles.reads).toBe(1)
    expect(before.contexts).toMatchObject([{ announce: false, alone: true }])
    expect(lines()).toEqual(['[splits] AAA: recorded the split of 2026-12-15 with no stored price before it; no notice'])
  })

  it('an alone split with starts that cannot be read is announced', async () => {
    const s = await setup(aloneFrom)
    s.cycles.fail = true

    const { logged } = await quietly(() => s.record('AAA', [SPLIT]))

    expect(logged).toBe(1)
    expect(s.cycles.reads).toBe(1)
    expect(s.contexts).toMatchObject([{ announce: true, alone: true }])
    expect(log.mock.calls).toEqual([])
  })
})
