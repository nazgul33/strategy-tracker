import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { askTickerSplits, runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, priceOfToday, seedCloses } from './ib-day-fixture'
import { bar, FRI, SPLIT } from './ib-expected-split-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const PENDING = { ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false }

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

/** Two runs on TQQQ, the previous close stored, a split stored as pending, and a provider the test turns on and off. */
async function twoRuns() {
  const provider = { up: false }
  const s = await ibDaySetup({
    fetchLastClose: async () => {
      if (!provider.up) throw new Error('provider unreachable')
      return { date: IB_PREV, close: 500_000n, splits: [SPLIT] }
    },
  }, { refreshed: [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)], premarket: 505_000n })
  const b = await addIbRun(s.f, 'TQQQ', 'T2')
  await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
  await s.f.repos.priceSplitPendingRepo.put([PENDING])
  const kinds = (id: number) => s.f.ib.logs.filter((l) => l.runId === id).map((l) => l.kind)
  return { ...s, b, provider, kinds }
}

describe('the IB passes read the stored pending splits when the provider cannot be reached', () => {
  test('04:30 sends no orders and skips both runs split-pending; the pass that records the split sends them', async () => {
    const s = await twoRuns()
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...NONE, skipped: 2 })
    for (const id of [s.runId, s.b]) {
      expect(s.kinds(id)).toEqual(['skipped'])
      // the skip's plan is read with no last close, so the row's state reads no-close
      expect(JSON.parse(s.f.ib.logs.find((l) => l.runId === id)!.stateJson).blocked).toBe('no-close')
    }
    expect(s.f.ib.holds.map((h) => [h.runId, h.reason])).toEqual([[s.runId, 'no-data'], [s.b, 'no-data']])
    expect(s.f.ib.refs).toEqual([])
    expect(s.preCalls).toEqual([])
    expect(s.sent).toEqual(['Tq', 'T2'].map((name) => expect.stringContaining(t('ib-skipped-split-pending', 'en', { name, ticker: 'TQQQ', date: IB_TODAY }))))

    s.provider.up = true
    s.f.pendingSplits[0]!.lastTriedAtMs = 0 // the recorder tries a pending row again an hour after its last try
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...NONE, sent: 2 })
    expect(s.f.pendingSplits).toEqual([])
    for (const id of [s.runId, s.b]) expect(s.kinds(id)).toEqual(['skipped', 'morning'])
    expect(s.sent).toHaveLength(4)
  })

  test('a pending split that cannot be read counts as one', async () => {
    const s = await twoRuns()
    await s.f.repos.priceSplitPendingRepo.remove('TQQQ', [IB_TODAY])
    s.f.repos.priceSplitPendingRepo.list = async () => { throw new Error('db down') }
    expect(await askTickerSplits(s.deps, 'TQQQ', IB_TODAY)).toBe(true)
  })

  test('with no pending split an unreachable provider holds nothing back', async () => {
    const s = await twoRuns()
    await s.f.repos.priceSplitPendingRepo.remove('TQQQ', [IB_TODAY])
    s.deps.fetchPriceOfToday = async (_ticker, d) => priceOfToday(1_010_000n, d) // in the terms of the stored close
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...NONE, sent: 2 })
  })
})
