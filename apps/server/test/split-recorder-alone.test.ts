import { afterEach, beforeEach, describe, it, expect, spyOn, type Mock } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { makeSplitRecorder } from '../src/market/splits'
import { quietly, setup, SPLIT } from './split-recorder-fixture'
import { setup as noticeSetup } from './split-notice-fixture'
import { makeFakes } from './http-fakes'

const ev = (date: string, numerator = 2, denominator = 1): SplitEvent => ({ date, numerator, denominator })

// A split recorded alone: no stored price before it, no owner's row replaced, no ratio amended.
describe('makeSplitRecorder: a split recorded alone', () => {
  let log: Mock<typeof console.log>
  beforeEach(() => { log = spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { log.mockRestore() })

  it('a split recorded alone runs the merge and after-split steps with announce false and alone true', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' }) // no stored price before the split day

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toEqual([])
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual([SPLIT.date])
    expect(s.contexts).toEqual([{ replacedOwner: false, refreshed: false, announce: false, alone: true, older: [], amendedFrom: null }])
  })

  it('a record with a stored price before it is not alone', async () => {
    const s = await setup()

    await s.record('AAA', [SPLIT])

    expect(s.contexts).toMatchObject([{ alone: false, announce: true }])
  })

  it('it is left out of older and logs the new line', async () => {
    const s = await setup({ from: '2026-10-01' }) // today 2026-12-16: the tenth trading day before it is 2026-12-02
    s.provider.splits = [ev('2026-09-01'), ev('2026-10-05'), SPLIT] // the first is dated before the oldest stored day

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 3, pending: 0 })

    expect(s.contexts.map((c) => [c.alone, c.announce])).toEqual([[true, false], [false, false], [false, true]])
    expect(s.contexts.map((c) => c.older)).toEqual([[], [], [{ effectiveOn: '2026-10-05', numerator: 2, denominator: 1 }]])
    expect(log.mock.calls.map((c) => c.join(' '))).toEqual([
      '[splits] AAA: recorded the split of 2026-09-01 with no stored price before it; no notice',
      '[splits] AAA: recorded the split of 2026-10-05 quietly (older than ten trading days and before every IB run\'s current cycle)',
    ])
  })

  it('a split alone carries no summary when nothing else of the group is announced', async () => {
    const s = await setup({ from: '2026-10-01' })
    s.provider.splits = [ev('2026-09-01'), ev('2026-10-05')]

    await s.record('AAA', [ev('2026-10-05')], { quiet: true })

    expect(s.contexts.map((c) => [c.alone, c.announce, c.older])).toEqual([[true, false, []], [false, false, []]])
  })

  it('the notice sends nothing for it', async () => {
    const f = makeFakes()
    const n = noticeSetup({ ib: [{ id: 1, name: 'ib run', ticker: 'TQQQ', status: 'active' }] })
    const told: string[] = []
    const record = makeSplitRecorder({
      fetchBars: async () => ({ bars: [], splits: [] }), repos: f.repos, today: () => '2026-12-09', cycleStarts: async () => [],
      onRecorded: async (split, ctx) => { told.push(split.effectiveOn); await n.notice(split, ctx) },
    })

    expect(await record('TQQQ', [ev('2026-12-08')])).toEqual({ recorded: 1, pending: 0 })

    expect(told).toEqual(['2026-12-08'])
    expect(n.sent).toEqual([])
    expect(n.rows).toEqual([])
  })

  it('an alone split that an IB run\'s cycle assumes is announced (refreshed false); one before every cycle stays silent with its log line', async () => {
    const assumed = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' })
    assumed.cycles.starts = ['2026-12-10', '2026-12-16']

    await assumed.record('AAA', [SPLIT])

    expect(assumed.cycles.reads).toBe(1)
    expect(assumed.contexts).toEqual([{ replacedOwner: false, refreshed: false, announce: true, alone: true, older: [], amendedFrom: null }])
    expect(log.mock.calls).toEqual([])

    const before = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' })
    before.cycles.starts = ['2026-12-16']

    await before.record('AAA', [SPLIT])

    expect(before.cycles.reads).toBe(1)
    expect(before.contexts).toMatchObject([{ announce: false, alone: true }])
    expect(log.mock.calls.map((c) => c.join(' '))).toEqual(['[splits] AAA: recorded the split of 2026-12-15 with no stored price before it; no notice'])
  })

  it('an alone split with starts that cannot be read is announced', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' })
    s.cycles.fail = true

    const { logged } = await quietly(() => s.record('AAA', [SPLIT]))

    expect(logged).toBe(1)
    expect(s.cycles.reads).toBe(1)
    expect(s.contexts).toMatchObject([{ announce: true, alone: true }])
    expect(log.mock.calls).toEqual([])
  })
})
