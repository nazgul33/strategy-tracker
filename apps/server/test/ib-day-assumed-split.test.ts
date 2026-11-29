import { describe, test, expect } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'

const FRI = '2026-12-04'
const SPLIT: SplitEvent = { date: IB_TODAY, numerator: 2, denominator: 1 }
const bar = (date: string, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })
/** The provider's answer on the morning of a 2-for-1 split: the split, the halved last close and the halved earlier bars. */
const REPORTED = { splits: [SPLIT], refreshed: [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)], close: { date: IB_PREV, close: 500_000n }, premarket: 505_000n }
const HOW = 'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.'
const ASSUMED = 'Assumed until you answer'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

/** A run on TQQQ since Friday holding 10 shares at 100.0000, with both closes stored on the old basis. */
async function holding(o: Parameters<typeof ibDaySetup>[1] = {}): Promise<Setup> {
  const s = await ibDaySetup({}, o)
  s.f.ib.cycles[0]!.startDate = FRI
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, FRI)
  await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
  return s
}
const stateOf = (s: Setup, n = 0) => JSON.parse(s.f.ib.logs[n]!.stateJson)
const closesOf = async (s: Setup) => (await s.f.repos.priceHistoryRepo.listForTicker('TQQQ')).map((r) => [r.tradeDate, r.close])

describe('the IB 04:30 job: a split the provider reports', () => {
  test('a split reported that morning is recorded, assumed and explained in that morning\'s orders', async () => {
    const s = await holding(REPORTED)
    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 1, paused: 0, skipped: 0, failed: 0 })
    expect(s.f.priceSplits).toEqual([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, source: 'provider', recordedAt: expect.any(String) }])
    expect(await closesOf(s)).toEqual([[FRI, 500_000n], [IB_PREV, 500_000n]])

    expect(s.sent).toHaveLength(1)
    const lines = s.sent[0]!.split('\n')
    expect(lines[0]).toBe(`Tq  TQQQ — Infinite Buying orders for ${IB_TODAY} (cycle 1)`)
    expect(lines[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
    expect(lines[2]).toBe(HOW)
    expect(s.sent[0]).toContain('Last close: $50.00')
    expect(s.sent[0]).toContain('Shares: 20  Average price: $50.00')
    expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.ib.corrections).toEqual([])

    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
    expect(stateOf(s)).toMatchObject({ shares: 20, avg: '500000', lastClose: '500000' })
    expect(stateOf(s).assumedSplits).toEqual([
      { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 10, avgBefore: '1000000', shares: 20, avg: '500000' },
    ])
  })

  test('asks once per ticker of the active runs on every pass', async () => {
    const s = await ibDaySetup()
    await addIbRun(s.f, 'TQQQ', 'T2')
    await addIbRun(s.f, 'SOXL', 'Sx')
    const paused = await addIbRun(s.f, 'UPRO', 'Up')
    await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
    const events: string[] = []
    const fetchLastClose = s.deps.fetchLastClose
    s.deps.fetchLastClose = async (ticker) => { events.push(`ask ${ticker}`); return fetchLastClose(ticker) }
    const insert = s.f.repos.ibDayLogRepo.insert.bind(s.f.repos.ibDayLogRepo)
    s.f.repos.ibDayLogRepo.insert = async (row) => { events.push(`log ${row.kind}`); return insert(row) }

    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 3, paused: 1, skipped: 0, failed: 0 })
    expect(events).toEqual(['ask TQQQ', 'ask SOXL', 'log morning', 'log morning', 'log morning', 'log paused'])
    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 0, paused: 1, skipped: 0, failed: 0 })
    expect(s.fetched).toEqual(['TQQQ', 'SOXL', 'TQQQ', 'SOXL'])
    expect(s.f.ib.logs).toHaveLength(4)
  })

  test('a flat run gets the holds-no-shares line', async () => {
    const s = await ibDaySetup({}, { ...REPORTED, refreshed: [bar(IB_PREV, 500_000n)] })
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 1, paused: 0, skipped: 0, failed: 0 })
    const lines = s.sent[0]!.split('\n')
    expect(lines[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer; the run holds no shares.')
    expect(lines[2]).toBe(HOW)
    expect(s.sent[0]).toContain('first buy')
    expect(stateOf(s).assumedSplits).toEqual([
      { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 0, avgBefore: null, shares: 0, avg: null },
    ])
  })

  test('a split on the first day of a new cycle is assumed there with no shares', async () => {
    const s = await holding(REPORTED)
    await ibFill(s.f, s.runId, 'sell', 10, 1_100_000n, IB_PREV)
    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 1, paused: 0, skipped: 0, failed: 0 })
    expect(s.f.ib.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, FRI], [2, IB_TODAY]])
    const lines = s.sent[0]!.split('\n')
    expect(lines[0]).toContain('cycle 2')
    expect(lines[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer; the run holds no shares.')
    expect(stateOf(s)).toMatchObject({ cycleSeq: 2, kind: 'first-buy', shares: 0 })
    expect(stateOf(s).assumedSplits).toMatchObject([{ effectiveOn: IB_TODAY, sharesBefore: 0, avgBefore: null, shares: 0, avg: null }])
  })

  test('an answered split is not explained', async () => {
    const s = await holding({ splits: [SPLIT], premarket: 505_000n })
    await seedCloses(s.f, 'TQQQ', [[FRI, 500_000n], [IB_PREV, 500_000n]])
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [], null)
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    await addIbCorrection(run, { kind: 'split', effectiveOn: IB_TODAY }, { repos: s.f.repos, now: { today: IB_TODAY, time: '04:15' } })
    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 1, paused: 0, skipped: 0, failed: 0 })
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.sent[0]).not.toContain(ASSUMED)
    expect(s.sent[0]).not.toContain(HOW)
    expect(s.sent[0]!.split('\n')[1]).toContain('Mode: ')
    expect(s.sent[0]).toContain('Shares: 20  Average price: $50.00')
    expect(stateOf(s)).toMatchObject({ shares: 20, avg: '500000' })
    expect(stateOf(s).assumedSplits).toEqual([])
  })

  test('an owner\'s split assumed by another run uses the entered-by-hand line', async () => {
    const s = await holding({ premarket: 505_000n })
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 })
    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 1, paused: 0, skipped: 0, failed: 0 })
    expect(await closesOf(s)).toEqual([[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
    const lines = s.sent[0]!.split('\n')
    expect(lines[1]).toBe('A 2-for-1 split on 2026-12-08 was entered by hand. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
    expect(lines[2]).toBe(HOW)
    expect(s.sent[0]).toContain('Last close: $50.00')
    expect(stateOf(s).assumedSplits).toEqual([
      { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, source: 'owner', sharesBefore: 10, avgBefore: '1000000', shares: 20, avg: '500000' },
    ])
  })

  test('a paused row and a skipped row carry the assumed split too', async () => {
    const paused = await holding()
    await paused.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [], null)
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused', null)
    expect(await runIbMorning(paused.deps, { last: false })).toEqual({ sent: 0, paused: 1, skipped: 0, failed: 0 })
    expect(paused.f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
    expect(stateOf(paused).assumedSplits).toMatchObject([{ effectiveOn: IB_TODAY, sharesBefore: 10, shares: 20 }])

    // Cycle 1 from 2026-12-02: 10 shares bought, a 2-for-1 split recorded for 12-03 and not answered, 20 shares sold on Friday.
    const waiting = await ibDaySetup()
    waiting.f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(waiting.f, waiting.runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await waiting.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [], null)
    await ibFill(waiting.f, waiting.runId, 'sell', 20, 600_000n, FRI)
    expect(await runIbMorning(waiting.deps, { last: true })).toEqual({ sent: 0, paused: 0, skipped: 1, failed: 0 })
    expect(stateOf(waiting)).toMatchObject({ blocked: 'unsettled' })
    expect(stateOf(waiting).assumedSplits).toEqual([
      { effectiveOn: '2026-12-03', ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 10, avgBefore: '1000000', shares: 20, avg: '500000' },
    ])
  })

  test('a pending split leaves the close missing, so the run is retried', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, REPORTED)
      s.f.ib.cycles[0]!.startDate = FRI
      await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, FRI)
      await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n]])
      s.deps.recordSplits = makeSplitRecorder({ fetchBars: async () => { throw new Error('bars down') }, repos: s.f.repos, today: s.deps.today })
      expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 0, paused: 0, skipped: 0, failed: 1 })
      expect(s.sent).toEqual([])
      expect(s.f.ib.logs).toEqual([])
      expect(s.f.ib.holds).toEqual([])
      expect(s.f.ib.refs).toEqual([])
      expect(s.f.priceSplits).toEqual([])
      expect(await closesOf(s)).toEqual([[FRI, 1_000_000n]])
      expect(s.preCalls).toEqual([])
    } finally {
      restore()
    }
  })

  test('the safety net still holds a run when the provider reports nothing', async () => {
    const s = await ibDaySetup()
    await seedCloses(s.f, 'TQQQ', [[FRI, 100_000n], [IB_PREV, 50_000n]])
    expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 0, paused: 1, skipped: 0, failed: 0 })
    expect(s.fetched).toEqual(['TQQQ'])
    expect(s.f.priceSplits).toEqual([])
    expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]!.split('\n')).toEqual([
      '⚠️ Tq  TQQQ — prices moved like a stock split, and the provider reports none. The run is paused.',
      'The last two closes: 2026-12-04 $10.00, 2026-12-07 $5.00.',
      'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.',
    ])
    expect(stateOf(s)).toMatchObject({ blocked: 'paused', assumedSplits: [] })
  })
})
