import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/core'
import { t } from '@st/telegram/i18n'
import { dayChange, orderDayPlan } from '../src/domain/ib/day-change'
import { logRow } from '../src/domain/ib/day-log'
import { backfillDayPlans } from '../src/domain/ib/plan-backfill'
import type { IbDelivery } from '../src/domain/ib/repo-types'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { cancelDueDays } from '../src/wire/ib-due-cancels'
import { openSplitEvents } from '../src/wire/split-events'
import { IB_PREV, IB_TODAY, ibFill, silence } from './ib-day-fixture'
import { holdingDay } from './ib-plan-fixture'

// Days as the code before the stored plan left them (a sent row and no part), given their parts as at start-up, then read by the code of today.

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

type State = Record<string, unknown>
interface Old { day?: ISODate; delivery?: IbDelivery | null; edit?: (state: State) => void }

/** The `morning` row the run's plan of now gives, dated `day`, written at its 04:30 with no part; then the backfill. */
async function backfilled(old: Old = {}, premarket?: bigint) {
  const d = await holdingDay(premarket === undefined ? {} : { premarket })
  const { f, runId, run, plans } = d
  const day = old.day ?? IB_TODAY
  const { cycle, plan } = await orderDayPlan(run, plans)
  const row = logRow('morning', runId, cycle.seq, plan, nyInstant(day, '04:30'))
  const state = { ...JSON.parse(row.stateJson), date: day } as State
  old.edit?.(state)
  await f.repos.ibDayLogRepo.insert({
    ...row, tradeDate: day, stateJson: JSON.stringify(state), delivery: old.delivery === undefined ? 'telegram' : old.delivery,
  })
  expect(await backfillDayPlans(f.repos, () => {})).toBe(2)
  d.at('10:00')
  return d
}

const fromSource = (source: string) => (state: State) => { state.ref = { ...(state.ref as State), source } }
const split = (f: Awaited<ReturnType<typeof holdingDay>>['f'], hhmm: string) =>
  f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }], [], '2026-12-04')
    .then(() => { for (const s of f.priceSplits) s.recordedAtMs = nyInstant(IB_TODAY, hhmm) * 1000 })

describe('a backfilled day and the readers', () => {
  test.each(['last-close', 'provisional-close'])('"Resend" and the retry of an undelivered day priced on the %s send nothing and do not throw', async (source) => {
    const d = await backfilled({ delivery: 'none', edit: fromSource(source) })
    expect((await d.f.repos.ibDayPlanRepo.full(d.runId, IB_TODAY))[0]!.price!.source).toBe(source as never)
    expect(await d.req('POST', `/api/ib/runs/${d.runId}/resend`)).toMatchObject({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(await runIbMorning(d.deps, { kind: 'early' })).toMatchObject({ sent: 0, failed: 0 })
    expect(d.sent).toEqual([])
    expect(d.f.ib.logs).toHaveLength(1)
    expect(d.f.ib.plans).toHaveLength(2)
  })

  test('a day with no cycle number is of no other cycle', async () => {
    const d = await backfilled({ edit: (s) => { delete s.cycleSeq } })
    expect(d.f.ib.plans.map((p) => p.cycleSeq)).toEqual([null, null])
    expect(await dayChange(d.run, d.plans)).toBeNull()
    await ibFill(d.f, d.runId, 'buy', 5, 90_000n, IB_PREV)
    expect((await dayChange(d.run, d.plans))!.differs).toEqual(['limit', 'close'])
  })

  test('the pass of the trading day after serves that day and gives the old one nothing', async () => {
    const d = await backfilled({ day: IB_PREV, delivery: 'none' })
    const old = structuredClone(d.f.ib.plans)
    d.at('04:30')
    expect(await runIbMorning(d.deps, { kind: 'early' })).toMatchObject({ sent: 1, paused: 0, skipped: 0, failed: 0 })
    expect(d.sent).toHaveLength(1)
    expect(d.f.ib.plans.filter((p) => p.tradeDate === IB_PREV)).toEqual(old)
    expect(d.f.ib.plans.filter((p) => p.tradeDate === IB_TODAY)).toHaveLength(2)
    expect(d.f.ib.logs.filter((r) => r.tradeDate === IB_PREV)).toHaveLength(1)
    expect([d.f.ib.cancels, d.f.ib.holds]).toEqual([[], []])
  })

  test('a split recorded since does not cancel the old day', async () => {
    const d = await backfilled({ day: IB_PREV })
    await split(d.f, '09:00')
    d.at('04:30')
    await cancelDueDays(d.after)
    expect(d.f.ib.cancels.filter((c) => c.tradeDate === IB_PREV)).toEqual([])
    expect(d.sent).toEqual([])
  })
})

describe('a backfilled day that is the order day still', () => {
  test.each(['telegram', 'web', null] as const)('delivered (%s): the passes fix and send nothing', async (delivery) => {
    const d = await backfilled({ delivery })
    for (const kind of ['early', 'retry', 'final'] as const) await runIbMorning(d.deps, { kind })
    expect(d.sent).toEqual([])
    expect([d.f.ib.logs.length, d.f.ib.plans.length, d.f.ib.cancels.length, d.f.ib.holds.length]).toEqual([1, 2, 0, 0])
  })

  test('undelivered: the pass sends the stored orders once, as for any day', async () => {
    const d = await backfilled({ delivery: 'none' })
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
    await runIbMorning(d.deps, { kind: 'early' })
    expect(d.sent).toHaveLength(1)
    expect(d.f.ib.logs.map((r) => r.kind)).toEqual(['morning', 'resend'])
    expect(d.f.ib.plans).toHaveLength(2)
  })

  test('priced on the last close, with the same orders at the stored price of today: no notice', async () => {
    const d = await backfilled({ edit: fromSource('last-close') })
    d.f.ib.refs[0]!.price = 100_000n
    await runIbMorning(d.deps, { kind: 'early' })
    expect(d.sent).toEqual([])
  })

  test('with other orders at the stored price of today: one plain notice, no orders', async () => {
    const d = await backfilled({ edit: fromSource('last-close') }, 70_000n)
    d.f.ib.refs[0]!.price = 101_000n
    for (const kind of ['early', 'early'] as const) await runIbMorning(d.deps, { kind })
    expect(d.sent).toEqual([t('ib-books-changed', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })])
    expect(d.f.ib.logs.map((r) => r.kind)).toEqual(['morning', 'changed'])
    expect([d.f.ib.plans.length, d.f.ib.cancels.length]).toEqual([2, 0])
  })

  test('a state with no assumed splits and a split recorded hours before the row: no cancel', async () => {
    const d = await backfilled({ edit: (s) => { delete s.assumedSplits } })
    await split(d.f, '02:00')
    // The price of today is on the split's basis, or the stored price alone would show a jump.
    d.f.ib.refs[0]!.price = 50_500n
    await cancelDueDays(d.after)
    expect(d.f.ib.cancels).toEqual([])
    expect(d.sent).toEqual([])
  })

  test('a split recorded after the row cancels the day, as for any day', async () => {
    const d = await backfilled({ edit: (s) => { delete s.assumedSplits } })
    d.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    await split(d.f, '05:00')
    await openSplitEvents(d.after)
    expect(d.f.ib.cancels).toEqual([{ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect(d.sent).toHaveLength(1)
  })
})
