import { describe, test, expect } from 'bun:test'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { IB_MORNING_STEPS, runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, ibDaySetup, noneCorrection, seedCloses, silence } from './ib-day-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const SPLIT_CLOSES: [string, bigint][] = [['2026-12-04', 100_000n], ['2026-12-07', 50_000n]]
const ANSWER = 'Enter the split, or answer "no split", on the run page.'

/** `ibDaySetup` with the split pause on and a price of today in the terms of the last split close, so that only the closes differ. */
async function pausing(over: Parameters<typeof ibDaySetup>[0] = {}, o: Parameters<typeof ibDaySetup>[1] = {}) {
  const s = await ibDaySetup(over, { premarket: 50_500n, ...o })
  s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
  return s
}
const found = async (s: Awaited<ReturnType<typeof ibDaySetup>>) => (await s.f.repos.splitEventRepo.listForRun(s.runId)).map((e) => [e.found, e.effectiveOn])

describe('the IB 04:30 job: the split check', () => {
  test('a close that halved pauses the run, opens a hold, logs a paused row and names both closes', async () => {
    const { f, deps, sent, preCalls, fetched, runId } = await pausing()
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
      `A price check compared TQQQ 10.00 (close of 2026-12-04) with 5.00 (2026-12-07). That fits a split of 2 for 1. It can also be a real fall. Look at your share count at the broker. Run ${runId} "Tq" is paused.`,
      ANSWER,
    ])
    expect(f.priceSplits).toEqual([])
    expect(f.notifications[0]).toMatchObject({ runId, text: sent[0] })
    expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
    expect(fetched).toEqual(['TQQQ', 'TQQQ']) // the jump look's request and the split check's
    expect(f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 50_500n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
  })

  test('the next pass finds the run paused and adds nothing', async () => {
    const { f, deps, sent } = await pausing()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await runIbMorning(deps, { kind: 'early' })
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle') // its paused row serves it
    expect(sent).toHaveLength(1)
    expect(f.ib.logs).toHaveLength(1)
    expect(f.ib.holds).toHaveLength(1)
  })

  test('a no-split answer dated the day of the last close lets the orders through', async () => {
    const { f, deps, sent, runId } = await pausing()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await noneCorrection(f, runId, '2026-12-07')
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(sent[0]).toContain('Buy ')
    expect(f.ib.holds).toEqual([])
    expect(f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
  })

  test('a no-split answer dated within three trading days of the jump covers it too', async () => {
    const { f, deps, runId } = await pausing()
    await seedCloses(f, 'TQQQ', SPLIT_CLOSES)
    await noneCorrection(f, runId, '2026-12-04')
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
  })

  test('a later pair in a band, further from the answer, pauses again', async () => {
    const { f, deps, sent, runId } = await pausing({ today: () => '2026-12-15' }, { premarket: 25_250n })
    await seedCloses(f, 'TQQQ', [...SPLIT_CLOSES, ['2026-12-11', 50_000n], ['2026-12-14', 25_000n]])
    await noneCorrection(f, runId, '2026-12-07')
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.holds).toEqual([{
      id: expect.any(Number), runId, fromDate: '2026-12-15', toDate: null, reason: 'split-suspected', splitTrigger: 'closes', priceBefore: 50_000n, priceAfter: 25_000n,
    }])
    expect(sent[0]).toContain('with 2.50')
  })

  test('a recorded split dated the last close\'s day explains the jump: the run is paused for the record', async () => {
    const s = await pausing()
    await seedCloses(s.f, 'TQQQ', SPLIT_CLOSES)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-07', numerator: 2, denominator: 1 })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(await found(s)).toEqual([['recorded', '2026-12-07']])
    expect(s.sent).toHaveLength(1)
  })

  test('a recorded split dated today is the split of a jump between the two earlier closes', async () => {
    const s = await pausing()
    await seedCloses(s.f, 'TQQQ', SPLIT_CLOSES)
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(await found(s)).toEqual([['recorded', IB_TODAY]])
    expect(s.sent).toHaveLength(1)
  })

  test('a recorded split dated the earlier close\'s day does not explain the jump after it', async () => {
    const s = await pausing()
    await seedCloses(s.f, 'TQQQ', SPLIT_CLOSES)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect((await s.f.repos.ibRunRepo.get(s.runId))!.status).toBe('paused')
    expect(s.sent).toHaveLength(1)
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
      expect(fetched).toEqual(['TQQQ', 'TQQQ', 'TQQQ']) // the jump look, the split check and the run's own, each failing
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
      expect(fetched).toEqual(['TQQQ', 'TQQQ', 'TQQQ']) // the jump look, the split check and the run's own, each failing
      expect((await f.repos.ibRunRepo.get(runId))).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(f.ib.holds).toHaveLength(1)
      expect(f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
      expect(sent).toHaveLength(1)
      expect(sent[0]).toContain('The last closes of TQQQ (2026-12-04, 2026-12-07) are missing.')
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
    const get = f.repos.ibRunRepo.get.bind(f.repos.ibRunRepo)
    // From the pass's last step on: the runs are listed after it, and the next read of the run is the one under its lock.
    const cancelDueDays: typeof IB_MORNING_STEPS.cancelDueDays = async () => {
      f.repos.ibRunRepo.get = async (id: number) => {
        await f.repos.ibRunRepo.updateStatus(runId, 'closed', null)
        f.repos.ibRunRepo.get = get
        return get(id)
      }
    }
    expect(await runIbMorning(deps, { kind: 'early' }, { ...IB_MORNING_STEPS, cancelDueDays })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.holds).toEqual([])
    expect(sent).toEqual([])
  })
})
