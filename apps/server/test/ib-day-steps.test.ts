import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { closesMissing } from '../src/domain/ib/split-check'
import type { IbCorrectionRow } from '../src/domain/ib/repo-types'
import { IB_MORNING_STEPS, runIbMorning, type IbMorningSteps } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, ibDaySetup, noneCorrection, seedCloses, silence } from './ib-day-fixture'
import { HALVED, pausingSetup } from './ib-split-pass-fixture'

const MARK = { cause: 'split', splitOn: IB_TODAY } as const

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** The steps as they are, each naming itself and its arguments in `calls`, with the parts fixed by then. */
function recording(calls: unknown[][], parts: () => number): IbMorningSteps {
  return {
    sendPauseLines: async (deps, opts) => { calls.push(['lines', parts()]); await IB_MORNING_STEPS.sendPauseLines(deps, opts) },
    lookForJumps: async (deps, tickers) => { calls.push(['look', parts(), tickers]); await IB_MORNING_STEPS.lookForJumps(deps, tickers) },
    openSplitEvents: async (deps, ticker) => { calls.push(['events', parts(), ticker]); await IB_MORNING_STEPS.openSplitEvents(deps, ticker) },
    cancelDueDays: async (deps, only) => { calls.push(['cancels', parts(), only]); await IB_MORNING_STEPS.cancelDueDays(deps, only) },
  }
}

describe('the order of a pass', () => {
  test('the lines, the look, the events and the cancels come before any day is fixed', async () => {
    const s = await pausingSetup()
    const calls: unknown[][] = []
    await runIbMorning(s.deps, { kind: 'early' }, recording(calls, () => s.f.ib.plans.length))
    expect(calls).toEqual([['lines', 0], ['look', 0, undefined], ['events', 0, undefined], ['cancels', 0, undefined]])
    expect(s.f.ib.plans).toHaveLength(2)
  })

  test('a pass for one run sends no lines and looks at its ticker alone', async () => {
    const s = await pausingSetup()
    const calls: unknown[][] = []
    await runIbMorning(s.deps, { kind: 'early', only: s.runId }, recording(calls, () => s.f.ib.plans.length))
    expect(calls).toEqual([['look', 0, ['TQQQ']], ['events', 0, 'TQQQ'], ['cancels', 0, s.runId]])
    expect(s.f.ib.plans).toHaveLength(2)
  })
})

describe('a price look that fails', () => {
  test('is logged and told once, and the pass goes on', async () => {
    const s = await pausingSetup()
    const steps: IbMorningSteps = { ...IB_MORNING_STEPS, lookForJumps: async () => { throw new Error('look down') } }
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 100_000n, source: 'premarket', pricedAt: 1 })
    expect(await runIbMorning(s.deps, { kind: 'early' }, steps)).toMatchObject({ sent: 1, failed: 0 })
    await runIbMorning(s.deps, { kind: 'early' }, steps)
    expect(s.sent.filter((text) => text === t('ib-warn-look-error', 'en'))).toHaveLength(1)
    expect(s.sent).toHaveLength(2)
  })
})

describe('one message for a pause', () => {
  test('a jump at 04:30 on a run with shares', async () => {
    const s = await pausingSetup({ price: HALVED })
    expect(await s.pass('04:30')).toMatchObject({ sent: 0, paused: 1, failed: 0 })
    expect(s.sent).toHaveLength(1)
    expect(await s.holds()).toEqual([['split-suspected', IB_TODAY, null]])
    await s.slot('07:00')
    expect(s.sent).toHaveLength(1)
  })

  test('missing closes in a late pass', async () => {
    const s = await ibDaySetup({}, { close: 'throw' })
    s.deps.now = () => new Date(`${IB_TODAY}T07:00:00-05:00`)
    await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ paused: 1, skipped: 0, failed: 0 })
    expect(s.sent).toHaveLength(1)
    const events = await s.f.repos.splitEventRepo.listForRun(s.runId)
    expect(events.map((e) => [e.effectiveOn, e.found])).toEqual([[IB_PREV, 'missing']])
    await runIbMorning(s.deps, { kind: 'retry' })
    expect(s.sent).toHaveLength(1)
  })

  test('missing closes an answer covers are a day skipped for want of data, not a pause', async () => {
    const s = await ibDaySetup({}, { close: 'throw' })
    s.deps.now = () => new Date(`${IB_TODAY}T07:00:00-05:00`)
    await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
    await noneCorrection(s.f, s.runId, IB_PREV)
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ paused: 0, skipped: 1 })
    expect((await s.f.repos.ibRunRepo.get(s.runId))!.status).toBe('active')
  })

  test('the pause message that reached no chat is the one sent again: no cancel message of its own', async () => {
    const s = await pausingSetup()
    await s.pass('04:30')
    await s.split()
    const send = s.deps.send
    s.deps.send = async () => { throw new Error('chat down') }
    await s.slot('10:00')
    expect((await s.mark())?.by).toEqual(MARK)
    expect(s.f.ib.logs.find((l) => l.kind === 'cancelled')!.delivery).toBe('none')
    s.deps.send = send
    await s.slot('10:30')
    const listing = () => s.sent.filter((m) => m.includes('Cancel at the broker'))
    expect(listing()).toHaveLength(1)
    expect(s.sent.filter((m) => m.includes('Cancel at your broker'))).toEqual([])
    expect(s.f.ib.logs.find((l) => l.kind === 'cancelled')!.delivery).toBe('telegram')
    const told = s.sent.length
    await s.slot('11:00')
    expect(s.sent).toHaveLength(told)
  })
})

describe('closesMissing', () => {
  const closes = [{ tradeDate: '2026-12-03', close: 100_000n }]
  const base = { closes, corrections: [] as IbCorrectionRow[], prev: IB_PREV, prev2: '2026-12-04', late: true }
  const correction = (kind: IbCorrectionRow['kind'], effectiveOn: string): IbCorrectionRow => (
    { id: 1, runId: 1, kind, effectiveOn, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: 'x' }
  )

  test('both closes are missing and an older one is stored, in a late pass', () => {
    expect(closesMissing(base)).toBe(true)
    expect(closesMissing({ ...base, late: false })).toBe(false)
    expect(closesMissing({ ...base, closes: [] })).toBe(false)
    expect(closesMissing({ ...base, closes: [...closes, { tradeDate: IB_PREV, close: 1n }] })).toBe(false)
    expect(closesMissing({ ...base, closes: [...closes, { tradeDate: '2026-12-04', close: 1n }] })).toBe(false)
  })

  test('a split, manual or no-split answer from the last close\'s day on covers it; a cash one does not', () => {
    for (const kind of ['split', 'manual', 'none'] as const) {
      expect(closesMissing({ ...base, corrections: [correction(kind, IB_PREV)] })).toBe(false)
      expect(closesMissing({ ...base, corrections: [correction(kind, '2026-12-04')] })).toBe(true)
    }
    expect(closesMissing({ ...base, corrections: [correction('cash', IB_PREV)] })).toBe(true)
  })
})
