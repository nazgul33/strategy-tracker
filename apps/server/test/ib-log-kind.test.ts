import { describe, expect, test } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { t } from '@st/telegram/i18n'
import type { NyNow } from '../src/domain/ib/order-day'
import { logIbPlan } from '../src/domain/ib/resend'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const at = (time: string, today = IB_TODAY): NyNow => nyNow(today, time)
const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)
const stateOf = (s: Setup, n = 0) => JSON.parse(s.f.ib.logs[n]!.stateJson)

/** A run on TQQQ since Monday with Monday's close stored and no pre-market price at the pass. */
async function setup(over: Parameters<typeof ibDaySetup>[1] = {}, closes: [string, bigint][] = [[IB_PREV, 100_000n]]) {
  const s = await ibDaySetup({}, { premarket: null, ...over })
  await seedCloses(s.f, 'TQQQ', closes)
  return s
}

/** The owner's Resend (the route's `logIbPlan`) at `now`; the lines of the first message. */
async function resend(s: Setup, now: NyNow): Promise<string[]> {
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  const logged = await logIbPlan(run, 'en', { repos: s.f.repos, now })
  if (logged === 'blocked') throw new Error('the plan is blocked')
  logged.turn.done()
  return logged.chunks.join('\n').split('\n')
}

describe('the kind of a Resend row', () => {
  test('a provisional Resend at 04:29 of the order day is a provisional row; the 04:30 pass then plans, checks and sends the run', async () => {
    const s = await setup()
    await resend(s, at('04:29'))
    expect(kinds(s)).toEqual(['provisional'])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(kinds(s)).toEqual(['provisional', 'morning'])
    expect(s.sent).toHaveLength(1)
  })

  test('a provisional Resend at 20:00 the evening before is a provisional row dated the order day; that morning\'s 04:30 pass sends the run', async () => {
    const s = await setup()
    await resend(s, at('20:00', IB_PREV))
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['provisional', IB_TODAY]])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(kinds(s)).toEqual(['provisional', 'morning'])
  })

  test('after a provisional Resend at 04:29, a split-pending ticker still gets its skipped row and message on the 07:00 pass', async () => {
    const restore = silence()
    try {
      const split: SplitEvent = { date: IB_TODAY, numerator: 2, denominator: 1 }
      const s = await setup({ splits: [split] })
      s.deps.recordSplits = makeSplitRecorder({
        cycleStarts: async () => [],
        fetchBars: async () => { throw new Error('bars down') },
        repos: s.f.repos,
        today: s.deps.today,
      })
      await resend(s, at('04:29'))
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(kinds(s)).toEqual(['provisional', 'skipped'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('after a provisional Resend at 04:29, the safety-net split hold still pauses the run', async () => {
    const s = await setup({}, [['2026-12-04', 100_000n], [IB_PREV, 50_000n]])
    await resend(s, at('04:29'))
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(kinds(s)).toEqual(['provisional', 'paused'])
  })

  test('a provisional Resend on a Saturday for Monday\'s order day is a provisional row; Monday\'s 04:30 pass still plans and sends the run', async () => {
    const MON = '2026-12-14'
    const FRI = '2026-12-11'
    const s = await ibDaySetup({
      today: () => MON,
      fetchLastClose: async () => ({ date: FRI, close: 100_000n }),
    }, { premarket: null })
    await seedCloses(s.f, 'TQQQ', [[FRI, 100_000n]])
    await resend(s, at('10:00', '2026-12-12'))
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['provisional', MON]])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['provisional', MON], ['morning', MON]])
    expect(s.sent).toHaveLength(1)
  })

  test('a provisional Resend at 04:30 of the order day is a resend row and the 04:30 pass leaves the run', async () => {
    const s = await setup()
    await resend(s, at('04:30'))
    expect(kinds(s)).toEqual(['resend'])
    expect(stateOf(s).provisional).toBe(true)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.sent).toEqual([])
    expect(kinds(s)).toEqual(['resend'])
  })

  test('a final Resend is a resend row at any hour', async () => {
    const s = await setup()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    await resend(s, at('04:00'))
    expect(kinds(s)).toEqual(['resend'])
    expect(stateOf(s).provisional).toBe(false)
  })
})

describe('the reason line of a replacement', () => {
  const REPLACE = t('ib-orders-replace', 'en')
  const WHY = t('ib-orders-replace-provisional', 'en')

  test('a final Resend that replaces a provisional sent row has the reason line right after the replace line; one that replaces a final row has none', async () => {
    const s = await setup()
    await resend(s, at('05:00'))
    expect(stateOf(s).provisional).toBe(true)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    const second = await resend(s, at('05:10'))
    expect(second[1]).toBe(REPLACE)
    expect(second[2]).toBe(WHY)

    await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
    const third = await resend(s, at('05:20'))
    expect(third[1]).toBe(REPLACE)
    expect(third).not.toContain(WHY)
  })

  test('a provisional plan that replaces a provisional row has no reason line', async () => {
    const s = await setup()
    await resend(s, at('05:00'))
    await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
    const second = await resend(s, at('05:10'))
    expect(stateOf(s, 1).provisional).toBe(true)
    expect(second[1]).toBe(REPLACE)
    expect(second).not.toContain(WHY)
  })
})
