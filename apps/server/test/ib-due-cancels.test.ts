import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { IB_MORNING_STEPS, runIbMorning } from '../src/pipeline/ib-day'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { cancelDueDays } from '../src/wire/ib-due-cancels'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, priceOfToday, silence, type Fakes } from './ib-day-fixture'
import { fixSent, fixedDay, holdingDay } from './ib-plan-fixture'

// Nothing here goes through the step that follows a record, a removal or a stored price: the rows are there, as after a restart.

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

type Day = Awaited<ReturnType<typeof holdingDay>>

/** Gives each split row that has no moment the one the database would have stamped, `time` New York. */
const stamp = (f: Fakes, time = '05:00') => { for (const s of f.priceSplits) s.recordedAtMs ??= nyInstant(IB_TODAY, time) * 1000 }
/** An `n`-for-1 split dated today from the provider, with the stored closes put on its basis. */
async function record(f: Fakes, n: number, time?: string) {
  await f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: n, denominator: 1 }], [], '2026-12-04')
  stamp(f, time)
}
/** A split row alone, no price touched. */
async function owners(f: Fakes, ticker = 'TQQQ', effectiveOn = IB_TODAY, time?: string) {
  await f.repos.priceSplitRepo.recordOwner({ ticker, effectiveOn, numerator: 2, denominator: 1 })
  stamp(f, time)
}
/** A buy dated yesterday and booked late: the plan no longer gives the sent orders. */
const lateFill = (d: Day, runId = d.runId) => ibFill(d.f, runId, 'buy', 5, 90_000n, IB_PREV)
const cancels = (sent: string[]) => sent.filter((s) => s.includes('Cancel at your broker'))
/** The next write of a cancel fails. */
function failCancelOnce(f: Fakes) {
  const repo = f.repos.ibDayCancelRepo
  const write = repo.cancel.bind(repo)
  repo.cancel = async () => { repo.cancel = write; throw new Error('db down') }
}
/** An owner's 2-for-1 of today with the run's own answer, as the entry writes both, stamped `time` New York. */
async function entered(d: Day, time: string) {
  await d.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, {
    entry: { runId: d.runId, kind: 'split', effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null },
    replaceId: null,
  })
  stamp(d.f, time)
}
const pass = (d: Day) => runIbMorning(d.deps, { kind: 'retry' })
/** The day fixed with the split pause on. */
async function pausingDay() {
  const d = await fixedDay()
  d.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
  return d
}
/** The day fixed on the owner's 2-for-1 of today, which is removed after it. */
async function removedDay() {
  const d = await holdingDay({ premarket: 50_500n })
  await owners(d.f, 'TQQQ', IB_TODAY, '04:00')
  await runIbMorning(d.deps, { kind: 'early' })
  expect(await d.f.repos.priceSplitRepo.removeOwner('TQQQ', IB_TODAY)).toBe(true)
  return d
}

/** The next pass cancels the day for the split of today and tells once; the pass after says nothing more. */
async function cancelsOnce(d: Day) {
  expect(d.f.ib.cancels).toEqual([])
  await pass(d)
  expect(d.f.ib.cancels).toEqual([{ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
  expect(cancels(d.sent)).toHaveLength(1)
  expect(d.f.ib.holds.map((h) => h.reason)).toEqual(['no-data'])
  expect((await d.f.repos.ibRunRepo.get(d.runId))!.status).toBe('active')
  const told = d.sent.length
  expect(await pass(d)).toBe('idle')
  await runIbMorning(d.deps, { kind: 'early' })
  expect(d.sent).toHaveLength(told)
}
/** A pass makes no mark, no hold and no cancel message. */
async function keepsDay(d: Day) {
  await pass(d)
  expect(d.f.ib.cancels).toEqual([])
  expect(cancels(d.sent)).toEqual([])
  expect(d.f.ib.holds).toEqual([])
}

describe('a pass finds the cancels still owed from the stored rows', () => {
  test('a split the owner entered whose cancel failed', async () => {
    let market = 101_000n
    const d = await fixedDay({ fetchPriceOfToday: async (_ticker, day) => priceOfToday(market, day) })
    failCancelOnce(d.f)
    market = 50_500n // the price source answers in the split's terms by the time he enters it
    expect((await d.req('POST', `/api/ib/runs/${d.runId}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    stamp(d.f)
    expect(d.f.ib.cancels).toEqual([])
    await pass(d)
    // His entry closed the split's event, so the same pass fixes the day again, and the mark goes with the new list.
    expect(cancels(d.sent)).toHaveLength(1)
    expect(d.sent.at(-1)).toStartWith('New orders for today')
    expect(d.f.ib.cancels).toEqual([])
    const told = d.sent.length
    expect(await pass(d)).toBe('idle')
    await runIbMorning(d.deps, { kind: 'early' })
    expect(d.sent).toHaveLength(told)
  })

  test('a cancel that fails inside a pass leaves the run active for the next pass', async () => {
    const d = await removedDay()
    failCancelOnce(d.f)
    await pass(d)
    expect((await d.f.repos.ibRunRepo.get(d.runId))!.status).toBe('active')
    expect(d.f.ib.holds).toEqual([])
    await cancelsOnce(d)
  })

  test('reads the splits of a ticker once for all its runs', async () => {
    const d = await holdingDay()
    const two = await addIbRun(d.f, 'TQQQ', 'T2')
    await ibFill(d.f, two, 'buy', 10, 100_000n, IB_PREV)
    await runIbMorning(d.deps, { kind: 'early' })
    await d.f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false }])
    let splits = 0
    let pending = 0
    const listSplits = d.f.repos.priceSplitRepo.listForTicker.bind(d.f.repos.priceSplitRepo)
    const listPending = d.f.repos.priceSplitPendingRepo.list.bind(d.f.repos.priceSplitPendingRepo)
    d.f.repos.priceSplitRepo.listForTicker = (ticker) => { splits++; return listSplits(ticker) }
    d.f.repos.priceSplitPendingRepo.list = (ticker) => { pending++; return listPending(ticker) }
    await cancelDueDays(d.after)
    expect([splits, pending]).toEqual([1, 1])
  })

  test('an amended ratio of a split the orders were fixed on', async () => {
    const d = await holdingDay({ premarket: 50_500n })
    await record(d.f, 2, '04:00')
    await runIbMorning(d.deps, { kind: 'early' })
    await record(d.f, 3)
    expect(d.f.priceSplits[0]).toMatchObject({ numerator: 3, recordedAtMs: nyInstant(IB_TODAY, '04:00') * 1000 })
    await cancelsOnce(d)
  })

  test('a removed split the orders were fixed on', async () => {
    await cancelsOnce(await removedDay())
  })

  test('a recorded split the part does not assume is voided by the events of the pass before cancelDueDays looks', async () => {
    const d = await pausingDay()
    await record(d.f, 2)
    d.f.ib.refs[0]!.price = 50_500n
    const marks: number[] = []
    await runIbMorning(d.deps, { kind: 'retry' }, {
      ...IB_MORNING_STEPS, cancelDueDays: async (deps, only) => { marks.push(d.f.ib.cancels.length); await cancelDueDays(deps, only) },
    })
    expect(marks).toEqual([1])
    expect(d.f.ib.cancels).toEqual([{ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect((await d.f.repos.ibRunRepo.get(d.runId))!.status).toBe('paused')
    expect(d.sent).toHaveLength(2)
  })

  test('a run whose pause was cut off is still cancelled by cancelForSplit', async () => {
    const d = await pausingDay()
    await record(d.f, 2)
    d.f.ib.refs[0]!.price = 50_500n
    d.f.repos.splitEventRepo.open = async () => { throw new Error('event down') }
    await pass(d)
    expect(d.f.ib.cancels).toEqual([])
    expect([...(await cancelForSplit(d.after, { ticker: 'TQQQ', effectiveOn: IB_TODAY }, 'a recorded split'))]).toEqual([d.runId])
    expect(cancels(d.sent)).toHaveLength(1)
  })

  test('a price that jumped pauses the run, with one message that lists the orders to cancel', async () => {
    const d = await pausingDay()
    d.f.ib.refs[0]!.price = 50_000n
    await pass(d)
    expect((await d.f.repos.ibRunRepo.get(d.runId))!).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(d.f.ib.holds.map((h) => h.reason)).toEqual(['split-suspected', 'no-data'])
    expect(d.f.ib.cancels).toHaveLength(1)
    expect(d.sent).toHaveLength(2)
    expect(d.sent[1]).toContain('Cancel at the broker')
    await pass(d)
    expect(await pass(d)).toBe('idle')
    expect(d.sent).toHaveLength(2)
  })

  test('a price that jumped holds nothing while a split of the ticker is pending', async () => {
    const d = await fixedDay()
    d.f.ib.refs[0]!.price = 50_000n
    await d.f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false }])
    await keepsDay(d)
  })
})

describe('a pass cancels nothing', () => {
  test('for a late fill alone', async () => {
    const d = await fixedDay()
    await lateFill(d)
    await keepsDay(d)
  })

  test('for a split the owner entered just before the orders were fixed', async () => {
    const d = await holdingDay({ premarket: 50_500n })
    await entered(d, '04:30')
    await runIbMorning(d.deps, { kind: 'early' })
    expect(d.f.ib.plans.map((p) => p.fixedAt)).toContain(d.f.priceSplits[0]!.recordedAtMs! / 1000)
    await lateFill(d)
    await keepsDay(d)
  })

  test.each(['split', 'none'] as const)('for a split answered %s', async (kind) => {
    const d = await fixedDay()
    await record(d.f, 2)
    await d.f.repos.ibCorrectionRepo.insert({
      runId: d.runId, kind, effectiveOn: IB_TODAY, ratioNum: kind === 'split' ? 2 : null, ratioDen: kind === 'split' ? 1 : null, shares: null, avgPrice: null, amountCents: null, note: null,
    })
    await keepsDay(d)
  })

  test.each([[2, 1], [4, 2]])('for a split the orders were fixed on, recorded as %i:%i', async (numerator, denominator) => {
    const d = await holdingDay({ premarket: 50_500n })
    await record(d.f, 2, '04:00')
    await runIbMorning(d.deps, { kind: 'early' })
    Object.assign(d.f.priceSplits[0]!, { numerator, denominator })
    await lateFill(d)
    await keepsDay(d)
  })

  test('from a state that cannot be read', async () => {
    const d = await removedDay()
    for (const p of d.f.ib.plans) p.stateJson = 'not a state'
    await keepsDay(d)
  })

  test('and keeps its counters with nothing suspect', async () => {
    const d = await fixedDay()
    expect(await pass(d)).toBe('idle')
    expect(await runIbMorning(d.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(d.sent).toHaveLength(1)
  })

  test('and a read that fails for one run does not stop the next', async () => {
    const d = await holdingDay({ premarket: 50_500n })
    const two = await addIbRun(d.f, 'TQQQ', 'T2')
    await ibFill(d.f, two, 'buy', 10, 100_000n, IB_PREV)
    await owners(d.f, 'TQQQ', IB_TODAY, '04:00')
    await runIbMorning(d.deps, { kind: 'early' })
    await d.f.repos.priceSplitRepo.removeOwner('TQQQ', IB_TODAY)
    const full = d.f.repos.ibDayPlanRepo.full.bind(d.f.repos.ibDayPlanRepo)
    d.f.repos.ibDayPlanRepo.full = async (id, day) => { if (id === d.runId) throw new Error('db down'); return full(id, day) }
    await pass(d)
    expect(d.f.ib.cancels.map((c) => c.runId)).toEqual([two])
  })
})
