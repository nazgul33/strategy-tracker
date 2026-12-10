import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/core'
import { runBooking, type BookInput, type FillBookingDeps } from '../src/domain/booking'
import { applyMrSplit } from '../src/domain/mr-split'
import { deleteFill, rebookFill, recalcRunState } from '../src/domain/recompute'
import type { HeldSplit } from '../src/domain/run-split-hold'
import { SPLIT_HOLD_FROM, type RunSplitAnswerRow } from '../src/domain/run-split-types'
import { mrSplitGate, splitGateCheck } from '../src/domain/split-gate'
import { fakeRepos, silentNotifier } from './booking-fakes'
import { createRun, expectKind } from './rebooking-fixture'

const TODAY: ISODate = '2026-12-10'
const DAY: ISODate = '2026-12-08'
const hold: HeldSplit = { effectiveOn: DAY, numerator: 1, denominator: 10, recorded: false, source: 'calendar' }
const answer = (o: Partial<RunSplitAnswerRow> = {}): RunSplitAnswerRow => ({
  id: 1, runId: 1, ticker: 'SPY', effectiveOn: DAY, numerator: 1, denominator: 5, kind: 'confirmed', sharesAfter: 2, cashInLieuCents: 300,
  sharesBefore: 10, stateBefore: null, createdAt: '2026-12-09 00:00:00', createdAtMs: 0, ...o,
})
const buy = (runId: number, filledOn: ISODate, o: Partial<BookInput> = {}): BookInput =>
  ({ runId, side: 'buy', shares: 10, priceStr: '100.00', feeCents: 0, filledOn, source: 'manual', ...o })

const answerRun = (f: ReturnType<typeof fakeRepos>, runId: number, o: Partial<RunSplitAnswerRow> = {}) => {
  const { id: _id, createdAt: _at, createdAtMs: _ms, ...rest } = answer(o)
  return f.repos.runSplitRepo.insert({ ...rest, runId })
}

// a run on SPY, the calendar's 1-for-10 on DAY, held from the day before
async function heldRun() {
  const f = fakeRepos()
  const runId = await createRun(f, 1_000_000)
  f._stores.settings[SPLIT_HOLD_FROM] = '2026-11-20'
  f._stores.cal.seed([{ ticker: 'SPY', effectiveOn: DAY, numerator: 1, denominator: 10 }])
  const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
  return { f, runId, deps }
}

describe('splitGateCheck', () => {
  test('held: a date on or after the hold day is split-held, an earlier one passes', () => {
    expect(() => splitGateCheck(hold, [], ['2026-12-07'])).not.toThrow()
    expect(() => splitGateCheck(hold, [], [DAY])).toThrow('the run is held')
    expect(() => splitGateCheck(hold, [], ['2026-12-07', '2026-12-09'])).toThrow()
    expect(() => splitGateCheck(hold, [], [DAY], { held: false })).not.toThrow()
  })

  test('answered: a date before the answer’s day is split-answered; none and later dates pass', () => {
    expect(() => splitGateCheck(null, [answer()], ['2026-12-07'])).toThrow('was answered')
    expect(() => splitGateCheck(null, [answer()], [DAY, '2026-12-09'])).not.toThrow()
    expect(() => splitGateCheck(null, [answer({ kind: 'none', sharesAfter: null })], ['2026-12-07'])).not.toThrow()
    expect(() => splitGateCheck(null, [answer({ kind: 'auto', sharesAfter: 0, sharesBefore: 0 })], ['2026-12-07'])).toThrow()
    expect(() => splitGateCheck(null, [answer()], ['2026-12-12', '2026-12-07'], { held: false })).toThrow()
  })

  test('the kinds', async () => {
    expect((await expectKind(async () => splitGateCheck(hold, [], [DAY]))).kind).toBe('split-held')
    expect((await expectKind(async () => splitGateCheck(null, [answer()], ['2026-12-01']))).kind).toBe('split-answered')
  })
})

describe('the MR booking gates', () => {
  test('a held run refuses a fill dated the split day, books one dated before it', async () => {
    const { f, runId, deps } = await heldRun()
    expect((await expectKind(() => runBooking(buy(runId, DAY), deps))).kind).toBe('split-held')
    expect((await expectKind(() => runBooking(buy(runId, '2026-12-09'), deps))).kind).toBe('split-held')
    expect(f._stores.fills).toHaveLength(0)
    expect((await f.repos.bucketRepo.loadState(runId)).cashCents).toBe(1_000_000)
    await runBooking(buy(runId, '2026-12-07'), deps)
    expect(f._stores.fills.map((x) => x.filledOn)).toEqual(['2026-12-07'])
  })

  test('a refused confirm leaves the pending row pending', async () => {
    const { f, runId, deps } = await heldRun()
    const pendingId = await f.repos.pendingRepo.insert({
      runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'SPY', shares: 5, price: 1_000_000n, fee: null, filledOn: DAY, status: 'pending',
      detectedSide: null, detectedShares: null, detectedPrice: null, detectedFilledOn: null, detectedFee: null, detectedAt: null,
    })
    expect((await expectKind(() => runBooking(buy(runId, DAY, { pendingId }), deps))).kind).toBe('split-held')
    expect(f._stores.pending[0]!.status).toBe('pending')
  })

  test('after an answer a new fill dated before its day is split-answered, and one dated on or after books', async () => {
    const { f, runId, deps } = await heldRun()
    await runBooking(buy(runId, '2026-12-07'), deps)
    await answerRun(f, runId)
    expect((await expectKind(() => runBooking(buy(runId, '2026-12-04', { shares: 3 }), deps))).kind).toBe('split-answered')
    expect(f._stores.fills).toHaveLength(1)
    await runBooking(buy(runId, '2026-12-09', { shares: 2 }), deps)
    expect(f._stores.fills).toHaveLength(2)
  })

  test('a none answer ends the hold and gates nothing', async () => {
    const { f, runId, deps } = await heldRun()
    await answerRun(f, runId, { kind: 'none', sharesAfter: null, cashInLieuCents: 0 })
    await runBooking(buy(runId, '2026-12-04'), deps)
    await runBooking(buy(runId, DAY, { shares: 4 }), deps)
    expect(f._stores.fills).toHaveLength(2)
  })

  test('a rebook, a delete and an edit across the day are refused after an answer', async () => {
    const { f, runId, deps } = await heldRun()
    await runBooking(buy(runId, '2026-12-07'), deps)
    await answerRun(f, runId)
    await runBooking(buy(runId, '2026-12-09', { shares: 2 }), deps)
    const edit = { fillId: 1, shares: 9, priceStr: '100.00', feeCents: 0 }
    expect((await expectKind(() => rebookFill(runId, edit, deps))).kind).toBe('split-answered')
    expect((await expectKind(() => rebookFill(runId, { fillId: 2, shares: 2, priceStr: '100.00', feeCents: 0, filledOn: '2026-12-07' }, deps))).kind).toBe('split-answered')
    expect((await expectKind(() => deleteFill(runId, 1, deps))).kind).toBe('split-answered')
    expect(f._stores.fills.map((x) => [x.id, x.shares, x.filledOn])).toEqual([[1, 10, '2026-12-07'], [2, 2, '2026-12-09']])
    // a post-split fill may change, and keep its date on the right side
    await rebookFill(runId, { fillId: 2, shares: 3, priceStr: '100.00', feeCents: 0, filledOn: '2026-12-10' }, deps)
    expect(f._stores.fills[1]).toMatchObject({ shares: 3, filledOn: '2026-12-10' })
  })

  test('a held run refuses an edit into the range but lets a delete through, so the owner can clear the fills before answering', async () => {
    const { f, runId, deps } = await heldRun()
    await runBooking(buy(runId, '2026-12-07'), deps)
    // a fill the hold did not stop: booked before the hold began, dated on the split day
    await f.repos.fillRepo.insert({ runId, bucketIdx: 1, side: 'buy', ticker: 'SPY', shares: 2, price: 1_000_000n, fee: 0, filledOn: DAY, source: 'manual' })
    const edit = { fillId: 1, shares: 10, priceStr: '100.00', feeCents: 0, filledOn: DAY }
    expect((await expectKind(() => rebookFill(runId, edit, deps))).kind).toBe('split-held')
    await deleteFill(runId, 2, deps)
    expect(f._stores.fills.map((x) => x.id)).toEqual([1])
  })

  test('recalc and a rebook after an answer rebuild through it', async () => {
    const { f, runId, deps } = await heldRun()
    await runBooking(buy(runId, '2026-12-07'), deps)
    const before = await f.repos.bucketRepo.loadState(runId)
    await answerRun(f, runId, { sharesBefore: 10, sharesAfter: 2, cashInLieuCents: 300 })
    const split = applyMrSplit(before, { effectiveOn: DAY, sharesBefore: 10, sharesAfter: 2, cashInLieuCents: 300 })
    await f.repos.bucketRepo.saveState(runId, split)
    const out = await recalcRunState(runId, { repos: f.repos, today: TODAY })
    expect(out.deltaCents).toBe(0)
    expect(out.state.buckets[0]).toMatchObject({ shares: 2, buyPrice: 5_000_000n })
    await runBooking(buy(runId, '2026-12-09', { shares: 3, priceStr: '90.00' }), deps)
    await rebookFill(runId, { fillId: 2, shares: 4, priceStr: '90.00', feeCents: 0 }, deps)
    const state = await f.repos.bucketRepo.loadState(runId)
    expect(state.buckets.slice(0, 2).map((b) => b.shares)).toEqual([2, 4])
    expect(state.cashCents).toBe(1_000_000 - 100_000 + 300 - 36_000)
  })
})

describe('mrSplitGate', () => {
  test('reads the run, the hold and the answers and applies the core', async () => {
    const { f, runId } = await heldRun()
    await expectKind(() => mrSplitGate(f.repos, runId, [DAY], TODAY))
    await mrSplitGate(f.repos, runId, ['2026-12-07'], TODAY)
    await mrSplitGate(f.repos, runId, [DAY], '2026-12-07')
    f._stores.runs.get(runId)!.status = 'closed'
    await mrSplitGate(f.repos, runId, [DAY], TODAY)
  })
})
