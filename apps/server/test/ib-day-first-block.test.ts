import { describe, expect, test } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { t } from '@st/telegram/i18n'
import { renderIbUnsentFinal } from '@st/telegram/ib'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'
import { nyNow } from './ny-now-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const FRI = '2026-12-04'
const OWNER_ON = '2026-12-03'
const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const RETRY = t('ib-skipped-retry', 'en', { until: '15:00' })
const HELD = t('ib-skipped-held', 'en')
const at = (hhmm: string) => () => new Date(`${IB_TODAY}T${hhmm}:00-05:00`)
const holdOf = (s: Setup) => [{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' as const }]
const kinds = (s: Setup) => s.f.ib.logs.map((l) => [l.kind, l.tradeDate])
const stateOf = (s: Setup, n = 0) => JSON.parse(s.f.ib.logs[n]!.stateJson)

/** A run since 12-01 holding 10 shares bought on 12-02, the closes of Friday and Monday at 100.0000 and a pre-market price of 101.0000. */
async function holding(o: Parameters<typeof ibDaySetup>[1] = { premarket: 1_010_000n }): Promise<Setup> {
  const s = await ibDaySetup({}, o)
  s.f.ib.cycles[0]!.startDate = '2026-12-01'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
  return s
}

const provider = (s: Setup, effectiveOn: string, numerator: number, denominator: number) =>
  s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn, numerator, denominator }, [])

/** Each skip reason: its setup and the `blocked` the plan is logged with (the plan reads `no-close` for `no-data` and `split-pending`). */
const BLOCKS: [string, () => Promise<Setup>, string][] = [
  ['no-data', async () => {
    const s = await ibDaySetup({}, { close: 'throw' })
    await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
    return s
  }, 'no-close'],
  ['split-pending', async () => {
    const split: SplitEvent = { date: IB_TODAY, numerator: 2, denominator: 1 }
    const bar = (date: string, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })
    const s = await ibDaySetup({}, { splits: [split], refreshed: [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)], close: { date: IB_PREV, close: 500_000n }, premarket: 505_000n })
    s.f.ib.cycles[0]!.startDate = FRI
    await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, FRI)
    await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
    s.deps.recordSplits = makeSplitRecorder({ cycleStarts: async () => [], fetchBars: async () => { throw new Error('bars down') }, repos: s.f.repos, today: s.deps.today })
    return s
  }, 'no-close'],
  ['split-expected', () => waiting(), 'split-expected'],
  ['split-merge', async () => {
    const s = await holding()
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
    await provider(s, FRI, 2, 1)
    return s
  }, 'split-merge'],
  ['split-books', async () => {
    const s = await holding()
    await provider(s, OWNER_ON, 1, 10)
    await ibFill(s.f, s.runId, 'sell', 8, 1_000_000n, FRI)
    return s
  }, 'split-books'],
]

/** Cycle 1 holds 10 shares and the orders sent on 12-07 sell them at that day's close: the run waits to be settled. */
async function assumedSoldOut(): Promise<Setup> {
  const s = await ibDaySetup()
  s.f.ib.cycles[0]!.startDate = '2026-12-02'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])
  return s
}

describe('the first pass that finds a run blocked', () => {
  test.each(BLOCKS)('%s: writes the skip, the day hold and one message with the retry and held lines', async (_reason, make, blocked) => {
    const restore = silence()
    try {
      const s = await make()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(kinds(s)).toEqual([['skipped', IB_TODAY]])
      expect(stateOf(s)).toMatchObject({ blocked })
      expect(s.f.ib.holds).toEqual(holdOf(s))
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]!.endsWith(` ${RETRY} ${HELD}`)).toBe(true)
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: s.sent[0] })
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
    } finally {
      restore()
    }
  })

  test('unsettled and no-funds get the skip and one message, no hold', async () => {
    const restore = silence()
    try {
      const unsettled = await assumedSoldOut()
      expect(await runIbMorning(unsettled.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(stateOf(unsettled, 1)).toMatchObject({ blocked: 'unsettled' })
      expect(unsettled.f.ib.holds).toEqual([])
      expect(unsettled.sent).toHaveLength(1)
      expect(unsettled.sent[0]!.split('\n')[0]!.endsWith(` ${RETRY}`)).toBe(true)
      expect(unsettled.sent[0]).not.toContain(HELD)

      const funds = await ibDaySetup()
      funds.f.ib.cycles[0]!.startDate = '2026-12-02'
      await ibFill(funds.f, funds.runId, 'buy', 1, 19_999_900n, '2026-12-03')
      await ibFill(funds.f, funds.runId, 'sell', 1, 1n, '2026-12-03')
      expect(await runIbMorning(funds.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(stateOf(funds)).toMatchObject({ blocked: 'no-funds' })
      expect(funds.f.ib.holds).toEqual([])
      expect(funds.sent).toEqual([t('ib-skipped-no-funds', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })])
    } finally {
      restore()
    }
  })

  test('a later pass that finds it still blocked writes nothing, counts waiting, and only the final pass sends the unsent message', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      for (const kind of ['early', 'retry', 'retry', 'final'] as const) expect(await runIbMorning(s.deps, { kind })).toEqual({ ...none, waiting: 1 })
      expect(kinds(s)).toEqual([['skipped', IB_TODAY]])
      expect(s.f.ib.holds).toEqual(holdOf(s))
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toBe(renderIbUnsentFinal({ name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, until: '15:00', close: '16:00' }, 'en'))
      expect(s.f.notifications).toHaveLength(2)
    } finally {
      restore()
    }
  })

  test('a run unblocked at 11:00 is sent by the 11:00 retry pass as a morning row and its day hold is deleted', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: 1_010_000n }, { now: at('04:30') })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.f.ib.holds).toEqual(holdOf(s))
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      s.deps.now = at('11:00')
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, sent: 1 })
      expect(kinds(s)).toEqual([['skipped', IB_TODAY], ['morning', IB_TODAY]])
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('Infinite Buying orders')
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle')
    } finally {
      restore()
    }
  })

  test('a run skipped unsettled and settled at 10:00 without a send is sent by the 10:30 pass', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      const run = (await s.f.repos.ibRunRepo.get(s.runId))!
      await settleAsAssumed(run, IB_PREV, { repos: s.f.repos, now: nyNow(IB_TODAY, '10:00') }, { acceptCycleEnd: true })
      expect(s.sent).toHaveLength(1)
      s.deps.now = at('10:30')
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, sent: 1 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate, JSON.parse(l.stateJson).cycleSeq])).toEqual([['morning', IB_PREV, 1], ['skipped', IB_TODAY, 1], ['morning', IB_TODAY, 2]])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('Buy ')
    } finally {
      restore()
    }
  })
})
