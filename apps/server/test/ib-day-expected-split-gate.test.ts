import { describe, expect, test } from 'bun:test'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { IB_PREV, IB_TODAY, silence, priceOfToday } from './ib-day-fixture'
import { FRI, SPLIT, bar, waiting, type Setup } from './ib-expected-split-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const rows = (s: Setup) => s.f.ib.logs.map((l) => [l.kind, l.tradeDate])
const AT_07_00 = () => new Date(`${IB_TODAY}T12:00:00Z`) // winter: New York is UTC-5

describe('the IB 07:00 pass: a split recorded while the pass waits', () => {
  /** The recorder behind the after-split step, as main wires it, and a pre-market fetch that records the split before it answers. */
  async function recordingDuringFetch() {
    const s = await waiting({ premarket: 505_000n })
    const after = makeIbAfterSplit({ repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: AT_07_00 })
    const record = makeSplitRecorder({
      cycleStarts: async () => [],
      fetchBars: async () => ({ bars: [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)], splits: [] }), repos: s.f.repos, today: () => IB_TODAY, onRecorded: async (split) => after(split),
    })
    const calls: string[] = []
    return { s, calls, record: () => record('TQQQ', [SPLIT]) }
  }

  test('the run is planned at once in that pass: its orders go out once, with no skipped row and no skip message', async () => {
    const restore = silence()
    try {
      const { s, record, calls } = await recordingDuringFetch()
      s.deps.fetchPriceOfToday = async () => {
        calls.push('fetch')
        await record()
        return priceOfToday(505_000n)
      }
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, sent: 1 })
      expect(calls).toEqual(['fetch'])
      expect(rows(s)).toEqual([['morning', IB_TODAY]])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[0]).toContain('The provider reports a 2-for-1 split on 2026-12-08.')
      expect(s.sent[0]).not.toContain('the split calendar lists')
      expect(s.f.ib.holds).toEqual([])
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    } finally {
      restore()
    }
  })

  test('a sent row that came in meanwhile (an owner\'s resend) still stops the pass: nothing is planned or skipped', async () => {
    const restore = silence()
    try {
      const { s, record } = await recordingDuringFetch()
      s.deps.fetchPriceOfToday = async () => {
        await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
        await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
        await record()
        return null
      }
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual(none)
      expect(rows(s)).toEqual([['resend', IB_TODAY]])
      expect(s.sent).toEqual([])
    } finally {
      restore()
    }
  })
})

describe('the IB 07:00 pass: the one retry', () => {
  test('a run that is blocked again after its retry gets the skip written from the plan the retried skipped day reads: one row, the day hold, one message', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: 1_010_000n }, { now: () => new Date('2026-12-08T15:00:00Z') })
      const list = s.f.repos.splitCalendarRepo.listForTicker
      let reads = 0
      // blocked when the plan reads the entries first, answered by the time the skipped day reads them (the second read), blocked again after that
      s.f.repos.splitCalendarRepo.listForTicker = async (ticker) => (++reads === 2 ? [] : list(ticker))
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, skipped: 1 })
      expect(reads).toBe(4)
      expect(rows(s)).toEqual([['skipped', IB_TODAY]])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'split-expected' })
      expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('the split calendar lists 2-for-1')
    } finally {
      restore()
    }
  })

  test('a run that is unblocked again at the retried skipped day counts failed: nothing is written or sent, the next pass serves it', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: 1_010_000n }, { now: () => new Date('2026-12-08T15:00:00Z') })
      const list = s.f.repos.splitCalendarRepo.listForTicker
      let reads = 0
      // blocked when the plan reads the entries first (odd reads), answered by the time the skipped day reads them again (even reads), twice over
      s.f.repos.splitCalendarRepo.listForTicker = async (ticker) => (++reads % 2 === 1 ? list(ticker) : [])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, failed: 1 })
      expect(reads).toBe(4)
      expect(rows(s)).toEqual([])
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toEqual([])
    } finally {
      restore()
    }
  })
})

describe('the IB 04:30 job: the gate comes before the split-suspected and the last-close checks', () => {
  test('closes in a split band and an expected split: the run is not paused for a suspected split; it is skipped at the first pass as split-expected, and the next pass counts it waiting', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: FRI, close: 100_000n }, { ticker: 'TQQQ', tradeDate: IB_PREV, close: 50_000n }])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
      expect(rows(s)).toEqual([['skipped', IB_TODAY]])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'split-expected' })
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
      expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(s.sent[0]).toContain('the split calendar lists 2-for-1')
    } finally {
      restore()
    }
  })

  test('no previous close and an expected split: the skip says split-expected, not no-data, and writes the day hold', async () => {
    const restore = silence()
    try {
      const s = await waiting({ close: 'throw' })
      s.f.priceHistory.splice(0, s.f.priceHistory.length)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'split-expected' })
      expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('the split calendar lists 2-for-1')
      expect(s.sent[0]).not.toContain('last close could not be fetched')
    } finally {
      restore()
    }
  })
})
