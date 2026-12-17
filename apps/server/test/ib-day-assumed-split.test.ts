import { describe, test, expect } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { buildIbOrdersKeyboard } from '@st/telegram'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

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
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.f.priceSplits).toEqual([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, source: 'provider', recordedAt: expect.any(String) }])
    expect(await closesOf(s)).toEqual([[FRI, 500_000n], [IB_PREV, 500_000n]])

    expect(s.sent).toHaveLength(1)
    const lines = s.sent[0]!.split('\n')
    expect(lines[0]).toBe(`Tq  TQQQ — Infinite Buying orders for ${IB_TODAY} (cycle 1)`)
    expect(lines[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
    expect(lines[2]).toBe(HOW)
    expect(s.sentExtras).toEqual([{ reply_markup: buildIbOrdersKeyboard(s.runId, [{ effectiveOn: '2026-12-08', label: 'Split as assumed' }], null) }])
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

  test('asks once per ticker of the active and paused runs on every pass', async () => {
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

    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 3, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(events).toEqual(['ask TQQQ', 'ask SOXL', 'ask UPRO', 'log morning', 'log morning', 'log morning', 'log paused'])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(s.fetched).toEqual(['TQQQ', 'SOXL', 'UPRO', 'TQQQ', 'SOXL', 'UPRO'])
    expect(s.f.ib.logs).toHaveLength(4)
  })

  test('a flat run gets the holds-no-shares line', async () => {
    const s = await ibDaySetup({}, { ...REPORTED, refreshed: [bar(IB_PREV, 500_000n)] })
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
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
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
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
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    await addIbCorrection(run, { kind: 'split', effectiveOn: IB_TODAY }, { repos: s.f.repos, now: nyNow(IB_TODAY, '04:15') })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.sent[0]).not.toContain(ASSUMED)
    expect(s.sent[0]).not.toContain(HOW)
    expect(s.sentExtras).toEqual([undefined])
    expect(s.sent[0]!.split('\n')[1]).toContain('Mode: ')
    expect(s.sent[0]).toContain('Shares: 20  Average price: $50.00')
    expect(stateOf(s)).toMatchObject({ shares: 20, avg: '500000' })
    expect(stateOf(s).assumedSplits).toEqual([])
  })

  test('an owner\'s split assumed by another run uses the entered-by-hand line', async () => {
    const s = await holding({ premarket: 505_000n })
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(await closesOf(s)).toEqual([[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
    const lines = s.sent[0]!.split('\n')
    expect(lines[1]).toBe('A 2-for-1 split on 2026-12-08 was entered by hand. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
    expect(lines[2]).toBe(HOW)
    expect(s.sent[0]).toContain('Last close: $50.00')
    expect(stateOf(s).assumedSplits).toEqual([
      { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, source: 'owner', sharesBefore: 10, avgBefore: '1000000', shares: 20, avg: '500000' },
    ])
  })

  test('two assumed splits get a dated button each, oldest first', async () => {
    const s = await holding({ premarket: 252_500n })
    await seedCloses(s.f, 'TQQQ', [[FRI, 250_000n], [IB_PREV, 250_000n]])
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_PREV, numerator: 2, denominator: 1 }, [])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.sentExtras).toEqual([{
      reply_markup: buildIbOrdersKeyboard(s.runId, [
        { effectiveOn: IB_PREV, label: 'Split as assumed (2026-12-07)' }, { effectiveOn: IB_TODAY, label: 'Split as assumed (2026-12-08)' },
      ], null),
    }])
  })

  test('a paused row and a skipped row carry the assumed split too', async () => {
    const paused = await holding()
    await paused.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused', null)
    expect(await runIbMorning(paused.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(paused.f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
    expect(stateOf(paused).assumedSplits).toMatchObject([{ effectiveOn: IB_TODAY, sharesBefore: 10, shares: 20 }])

    // Cycle 1 from 2026-12-02: 10 shares bought, a 2-for-1 split recorded for 12-03 and not answered, 20 shares sold on Friday.
    const waiting = await ibDaySetup()
    waiting.f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(waiting.f, waiting.runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await waiting.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [])
    await ibFill(waiting.f, waiting.runId, 'sell', 20, 600_000n, FRI)
    expect(await runIbMorning(waiting.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
    expect(stateOf(waiting)).toMatchObject({ blocked: 'unsettled' })
    expect(waiting.sent).toHaveLength(1)
    expect(waiting.sentExtras).toEqual([{ reply_markup: buildIbOrdersKeyboard(waiting.runId, [{ effectiveOn: '2026-12-03', label: 'Split as assumed' }], null) }])
    expect(stateOf(waiting).assumedSplits).toEqual([
      { effectiveOn: '2026-12-03', ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 10, avgBefore: '1000000', shares: 20, avg: '500000' },
    ])
  })

  test('the safety net still holds a run when the provider reports nothing', async () => {
    const s = await ibDaySetup()
    await seedCloses(s.f, 'TQQQ', [[FRI, 100_000n], [IB_PREV, 50_000n]])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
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

describe('the IB 04:30 job: a reported split that cannot be recorded', () => {
  const SKIPPED = `Tq  TQQQ — No orders yet today (${IB_TODAY}): the provider reports a split, but the price history could not be refreshed. The orders go out by themselves once the split is recorded.`
  const SKIPPED_TOLD = `${SKIPPED} The app keeps trying until 15:00 New York. If they never go out today, the day is held: it does not count toward reverse mode.`

  /** The holding run with both closes stored, and a recorder whose refresh of the stored prices fails while `provider.down` is set. */
  async function pending() {
    const s = await holding(REPORTED)
    const provider = { down: true, later: 0 }
    s.deps.recordSplits = makeSplitRecorder({
      cycleStarts: async () => [],
      fetchBars: async () => {
        if (provider.down) throw new Error('bars down')
        return { bars: REPORTED.refreshed, splits: [] }
      },
      repos: s.f.repos,
      today: s.deps.today,
      now: () => new Date(Date.now() + provider.later),
    })
    return { s, provider }
  }
  const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
    const restore = silence()
    try { return await run() } finally { restore() }
  }

  test('a pending split leaves the run unplanned even when the last close is stored: the first pass skips and holds the day', async () => {
    const { s } = await pending()
    expect(await quietly(() => runIbMorning(s.deps, { kind: 'early' }))).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
    expect(s.sent).toEqual([SKIPPED_TOLD])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
    expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.refs).toEqual([])
    expect(s.preCalls).toEqual([])
    expect(s.fetched).toEqual(['TQQQ'])
    expect(await closesOf(s)).toEqual([[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
  })

  test('the pass an hour later records the split and sends the orders on the new basis', async () => {
    const { s, provider } = await pending()
    await quietly(() => runIbMorning(s.deps, { kind: 'early' }))
    provider.down = false
    provider.later = 3_600_000 // the pending row waits for its hour
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, source: 'provider' }])
    expect(await closesOf(s)).toEqual([[FRI, 500_000n], [IB_PREV, 500_000n]])
    expect(s.sent).toHaveLength(2)
    expect(s.sent[0]).toBe(SKIPPED_TOLD)
    expect(s.sent[1]!.split('\n')[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
    expect(s.sent[1]).toContain('Last close: $50.00')
    expect(s.sent[1]).toContain('Reference price: $50.50 (pre-market price')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
    expect(s.f.ib.holds).toEqual([])
    expect(stateOf(s, 1)).toMatchObject({ shares: 20, avg: '500000', lastClose: '500000' })
  })

  test('the first pass skips a run whose split is pending, with its own message, the retry and held lines and a hold for the day', async () => {
    const { s } = await pending()
    expect(await quietly(() => runIbMorning(s.deps, { kind: 'retry' }))).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
    expect(stateOf(s)).toMatchObject({ blocked: 'no-close', lastClose: null, shares: 10, cycleSeq: 1 })
    expect(JSON.parse(s.f.ib.logs[0]!.ordersJson)).toEqual([])
    expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
    expect(s.sent).toEqual([SKIPPED_TOLD])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: SKIPPED_TOLD })
    expect(s.f.ib.refs).toEqual([])
    expect(s.preCalls).toEqual([])
    expect(s.f.priceSplits).toEqual([])
    expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'active', holdReason: null })

    expect(await quietly(() => runIbMorning(s.deps, { kind: 'retry' }))).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 })
    expect(s.f.ib.logs).toHaveLength(1)
    expect(s.f.ib.holds).toHaveLength(1)
    expect(s.sent).toHaveLength(1)
  })

  test('a provider that cannot be reached at the pass start does not stop the run', async () => {
    const s = await ibDaySetup({}, { close: 'throw' })
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
    expect(await quietly(() => runIbMorning(s.deps, { kind: 'early' }))).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.fetched).toEqual(['TQQQ'])
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain('Buy ')
    expect(s.sent[0]).toContain('Last close: $10.00')
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
  })

  test('a pending split of one ticker does not stop a run on another ticker', async () => {
    const { s } = await pending()
    await addIbRun(s.f, 'TQQQ', 'T2')
    const other = await addIbRun(s.f, 'SOXL', 'Sx')
    const reported = s.deps.fetchLastClose
    s.deps.fetchLastClose = async (ticker) => (ticker === 'TQQQ' ? reported(ticker) : { date: IB_PREV, close: 100_000n })
    expect(await quietly(() => runIbMorning(s.deps, { kind: 'early' }))).toEqual({ sent: 1, paused: 0, skipped: 2, waiting: 0, failed: 0 })
    expect(s.sent).toHaveLength(3)
    expect(s.sent[2]!.startsWith('Sx  SOXL')).toBe(true)
    expect(s.f.ib.logs.map((l) => [l.runId, l.kind])).toEqual([[s.runId, 'skipped'], [s.runId + 1, 'skipped'], [other, 'morning']])
    expect(s.f.ib.refs.map((r) => r.ticker)).toEqual(['SOXL'])
    expect(s.f.priceSplits).toEqual([])
  })
})
