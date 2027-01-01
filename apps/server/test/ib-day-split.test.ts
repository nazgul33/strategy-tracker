import { describe, test, expect } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, ibDaySetup, noneCorrection, seedCloses, silence } from './ib-day-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const SPLIT_CLOSES: [string, bigint][] = [['2026-12-04', 100_000n], ['2026-12-07', 50_000n]]

describe('the IB 04:30 job: the split check', () => {
  test('a close that halved pauses the run, opens a hold, logs a paused row and names both closes', async () => {
    const { f, deps, sent, preCalls, fetched, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(f.ib.holds).toEqual([{
      id: expect.any(Number), runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', splitTrigger: 'closes', priceBefore: 100_000n, priceAfter: 50_000n,
    }])
    expect(f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['paused', IB_TODAY]])
    expect(JSON.parse(f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'paused', cycleSeq: 1, assumedSplits: [] })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.split('\n')).toEqual([
      '⚠️ Tq  TQQQ — prices moved like a stock split, and the provider reports none. The run is paused.',
      'The last two closes: 2026-12-04 $10.00, 2026-12-07 $5.00.',
      'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.',
    ])
    expect(f.priceSplits).toEqual([])
    expect(f.notifications[0]).toMatchObject({ runId, text: sent[0] })
    expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
    expect(fetched).toEqual(['TQQQ'])
    expect(f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
  })

  test('the next pass finds the run paused and adds nothing', async () => {
    const { f, deps, sent } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await runIbMorning(deps, { kind: 'early' })
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle') // its paused row serves it
    expect(sent).toHaveLength(1)
    expect(f.ib.logs).toHaveLength(1)
    expect(f.ib.holds).toHaveLength(1)
  })

  test('a no-split answer dated the day of the last close lets the orders through', async () => {
    const { f, deps, sent, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await noneCorrection(f, runId, '2026-12-07')
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(sent[0]).toContain('Buy ')
    expect(f.ib.holds).toEqual([])
    expect(f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
  })

  test('a no-split answer dated before the last close does not cover it', async () => {
    const { f, deps, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await noneCorrection(f, runId, '2026-12-04')
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
  })

  test('a later pair in a band pauses again', async () => {
    const { f, deps, sent, runId } = await ibDaySetup({ today: () => '2026-12-09' })
    await seedCloses(f, 'TQQQ', [...SPLIT_CLOSES, ['2026-12-08', 25_000n]])
    await noneCorrection(f, runId, '2026-12-07')
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.holds).toEqual([{
      id: expect.any(Number), runId, fromDate: '2026-12-09', toDate: null, reason: 'split-suspected', splitTrigger: 'closes', priceBefore: 50_000n, priceAfter: 25_000n,
    }])
    expect(sent[0]).toContain('$5.00')
    expect(sent[0]).toContain('$2.50')
  })

  test('does not hold a run for a jump that a recorded split dated the last close\'s day explains', async () => {
    const { f, deps, sent, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-07', numerator: 2, denominator: 1 })
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'active', holdReason: null })
    expect(f.ib.holds).toEqual([])
    expect(sent[0]).toContain('Buy ')
  })

  test('a recorded split dated today does not explain a jump between the two earlier closes', async () => {
    const { f, deps, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
  })

  test('a recorded split dated the earlier close\'s day does not explain the jump after it', async () => {
    const { f, deps, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 })
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
  })

  test('a ratio outside every band is not a split', async () => {
    const { f, deps, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', [['2026-12-04', 100_000n], ['2026-12-07', 93_000n]])
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'active', holdReason: null })
  })

  test('two trading days without a close, an older one stored and the fetch failing: an early pass skips and holds the day (no-data), it does not pause the run', async () => {
    const restore = silence()
    try {
      const { f, deps, sent, fetched, preCalls, runId } = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(f, 'TQQQ', [['2026-12-03', 100_000n]])
      expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
      expect(f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
      expect(fetched).toEqual(['TQQQ', 'TQQQ'])
      expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'active', holdReason: null })
      expect(f.ib.holds).toEqual([{ id: expect.any(Number), runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
      expect(JSON.parse(f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'no-close', cycleSeq: 1 })
      expect(sent).toHaveLength(1)

      expect(await runIbMorning(deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
      expect(await f.repos.ibRunRepo.get(runId)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(f.ib.holds.map((h) => h.reason)).toContain('split-suspected')
    } finally {
      restore()
    }
  })

  test('two trading days without a close, an older one stored and the fetch failing: the last pass pauses the run, no bars named', async () => {
    const restore = silence()
    try {
      const { f, deps, sent, fetched, runId } = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(f, 'TQQQ', [['2026-12-03', 100_000n]])
      expect(await runIbMorning(deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
      expect(fetched).toEqual(['TQQQ', 'TQQQ'])
      expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(f.ib.holds).toHaveLength(1)
      expect(f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
      expect(sent).toHaveLength(1)
      expect(sent[0]).toContain('No bars were found')
      expect(sent[0]).toContain('2026-12-04')
      expect(sent[0]).toContain('2026-12-07')
    } finally {
      restore()
    }
  })

  test('no close stored at all (a new ticker) and the fetch failing: not a split, the run is skipped and its day held', async () => {
    const restore = silence()
    try {
      const { f, deps, sent, runId } = await ibDaySetup({}, { close: 'throw' })
      expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'active', holdReason: null })
      expect(f.ib.holds).toEqual([{ id: expect.any(Number), runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
      expect(sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('the run is read again inside the lock: one that was paused meanwhile is left alone', async () => {
    const { f, deps, sent, runId } = await ibDaySetup()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    const get = f.repos.ibRunRepo.get.bind(f.repos.ibRunRepo)
    f.repos.ibRunRepo.get = async (id: number) => {
      await f.repos.ibRunRepo.updateStatus(runId, 'closed', null)
      f.repos.ibRunRepo.get = get
      return get(id)
    }
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.holds).toEqual([])
    expect(sent).toEqual([])
  })
})
