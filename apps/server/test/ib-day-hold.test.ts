import { describe, test, expect } from 'bun:test'
import { ibReplay } from '@st/strategies/infinite-buying'
import { ensureCycle } from '../src/domain/ib/cycles'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import { logIbPlan, orderDayPlan, resendIfChanged } from '../src/domain/ib/resend'
import { sliceOf } from '../src/domain/ib/slice'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>
const NEXT = '2026-12-09'

/** A run started on 2026-12-02 with the closes it needs for the morning of IB_TODAY and its pre-market price stored. */
async function runWithReference(opts: { ticker?: string } = {}): Promise<Setup> {
  const s = await ibDaySetup({}, { runs: 0, ...opts })
  const runId = await addIbRun(s.f, s.ticker, 'Tq', '2026-12-02')
  await seedCloses(s.f, s.ticker, [[IB_PREV, 100_000n]])
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: s.ticker, tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
  return { ...s, runId }
}

const dayHold = (runId: number, day = IB_TODAY, to = NEXT) => ({ runId, fromDate: day, toDate: to, reason: 'no-data' as const })
const runOf = async (s: Setup) => (await s.f.repos.ibRunRepo.get(s.runId))!
const at = (s: Setup, today: string, time: string) => ({ repos: s.f.repos, now: nyNow(today, time) })

describe('the day hold of the order day', () => {
  test('the day hold is left out of the order day\'s plan: the page, "Resend" and resendIfChanged see the real plan', async () => {
    const s = await runWithReference()
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId))
    const deps = at(s, IB_TODAY, '10:00')

    const read = await orderDayPlan(await runOf(s), deps)
    expect(read.plan.blocked).toBeNull()
    expect(read.plan.orders.length).toBeGreaterThan(0)

    expect(await resendIfChanged(await runOf(s), 'en', deps)).not.toBeNull()
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['resend'])
  })

  test('"Resend" logs the real plan of a held order day', async () => {
    const s = await runWithReference()
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId))
    const logged = await logIbPlan(await runOf(s), 'en', at(s, IB_TODAY, '10:00'))
    expect(logged).toMatchObject({ date: IB_TODAY, logId: expect.any(Number) })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['resend'])
  })

  test('the day hold counts from the next trading day: the replay of 2026-12-09 reads 2026-12-08 held', async () => {
    const s = await runWithReference()
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId))
    const parts = await loadIbParts(await runOf(s), s.f.repos, NEXT)
    const cycle = parts.cycles.at(-1)!
    expect(ibReplay({ ...sliceOf(parts, cycle), target: IB_TODAY }).kind).toBe('held')
    const own = await loadIbParts(await runOf(s), s.f.repos, IB_TODAY)
    expect(ibReplay({ ...sliceOf(own, cycle), target: IB_TODAY }).kind).not.toBe('held')
  })

  test('a held day is not counted as a reverse day: the mode is kept and reverseDay is the same on the next trading day', async () => {
    // 19 shares at 105.00 bought on 2026-12-02 put the run into reverse mode from the next trading day (T 19.95 of 20).
    const morningOn = async (day: string, held: boolean) => {
      const s = await ibDaySetup({}, { runs: 0 })
      s.runId = await addIbRun(s.f, s.ticker, 'Tq', '2026-12-02')
      await ibFill(s.f, s.runId, 'buy', 19, 1_050_000n, '2026-12-02')
      if (held) await s.f.repos.ibHoldRepo.insert(dayHold(s.runId))
      return (await ensureCycle(await runOf(s), s.f.repos, day)).morning
    }
    const onHeldDay = await morningOn(IB_TODAY, true)
    expect(onHeldDay.mode).toBe('reverse')
    const next = await morningOn(NEXT, true)
    expect(next).toMatchObject({ mode: 'reverse', reverseDay: onHeldDay.reverseDay })
    expect((await morningOn(NEXT, false)).reverseDay).toBe(onHeldDay.reverseDay! + 1)
  })

  test('"Resend" deletes the day hold of its day and no other hold', async () => {
    const s = await runWithReference()
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId))
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId, IB_PREV, IB_TODAY))
    await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: '2026-12-03', toDate: '2026-12-04', reason: 'owner' })
    expect(await logIbPlan(await runOf(s), 'en', at(s, IB_TODAY, '10:00'))).not.toBe('blocked')
    expect(s.f.ib.holds.map((h) => [h.reason, h.fromDate])).toEqual([['no-data', IB_PREV], ['owner', '2026-12-03']])
  })

  test('a provisional row before 04:30 does not lift a hold', async () => {
    const s = await runWithReference()
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId, NEXT, '2026-12-10'))
    await seedCloses(s.f, s.ticker, [[IB_TODAY, 101_000n]])
    const logged = await logIbPlan(await runOf(s), 'en', at(s, NEXT, '03:00'))
    expect(logged).not.toBe('blocked')
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['provisional', NEXT]])
    expect(s.f.ib.holds).toHaveLength(1)
  })

  test('a send by the pass deletes the day hold of its day', async () => {
    const s = await runWithReference()
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId))
    expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
    expect(s.f.ib.holds).toEqual([])
  })

  test('checkLog of a skipped row of a held day reads same', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(s.f, s.ticker, [['2026-12-04', 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
      expect(s.f.ib.holds.map((h) => [h.reason, h.fromDate])).toEqual([['no-data', IB_TODAY]])
      const row = s.f.ib.logs[0]!
      expect(row.kind).toBe('skipped')
      const parts = await loadIbParts(await runOf(s), s.f.repos, NEXT)
      expect(parts.holds).toHaveLength(1)
      expect(checkLog(row, parts)).toMatchObject({ same: true, fields: [], ordersChanged: false })
    } finally {
      restore()
    }
  })
})

describe('"Resend" on a split-pending day (the controller\'s ruling F1)', () => {
  const pending = (ticker: string) => ({ ticker, effectiveOn: IB_PREV, numerator: 2, denominator: 1, quiet: false })

  test('nothing is logged or sent while a split of the ticker is pending; it is, once the split is recorded', async () => {
    const s = await runWithReference()
    await s.f.repos.ibHoldRepo.insert(dayHold(s.runId))
    await s.f.repos.priceSplitPendingRepo.put([pending(s.ticker)])
    const deps = at(s, IB_TODAY, '10:00')

    expect(await logIbPlan(await runOf(s), 'en', deps)).toBe('blocked')
    expect(await resendIfChanged(await runOf(s), 'en', deps, { sendProvisional: true })).toBeNull()
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.ib.holds).toHaveLength(1)

    await s.f.repos.priceSplitPendingRepo.remove(s.ticker, [IB_PREV])
    expect(await resendIfChanged(await runOf(s), 'en', deps, { sendProvisional: true })).not.toBeNull()
    expect(s.f.ib.holds).toEqual([])
  })

  test('a pending split of another ticker does not block', async () => {
    const s = await runWithReference()
    await s.f.repos.priceSplitPendingRepo.put([pending('OTHR')])
    expect(await logIbPlan(await runOf(s), 'en', at(s, IB_TODAY, '10:00'))).not.toBe('blocked')
  })
})
