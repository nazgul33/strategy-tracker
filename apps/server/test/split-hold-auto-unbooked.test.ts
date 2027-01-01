import { describe, expect, test } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { NewOrder, OrderStatus } from '../src/domain/repo-types'
import { findSplitRun } from '../src/domain/run-split-answer'
import { makeSplitHoldStart } from '../src/pipeline/split-hold-jobs'
import { holdStep } from '../src/pipeline/split-hold-step'
import { SPLIT_DAY, setup, type World } from './split-hold-jobs-fixture'
import { waitingFill } from './vr-day-fixture'

// C4 asks, instead of answering by itself, while a run with no shares may have a fill before the split that is not booked yet.
const DAY_BEFORE = '2026-12-04' // the last trading day before the split's day (Monday 2026-12-07)
const SPLIT = { ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10 }
const RECORDED = { replacedOwner: false, refreshed: true, announce: false, alone: false, older: [], amendedFrom: null }

const order = (runId: number, status: OrderStatus, tradeDate = DAY_BEFORE): NewOrder =>
  ({ runId, tradeDate, kind: 'buy_loc', bucketIdx: 0, limitPrice: 40_000n, shares: 2, status })
const pendingRow = (w: World, runId: number) => w.f.repos.pendingRepo.insert({
  runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'SOXL', shares: 2, price: 40_000n, fee: null, filledOn: DAY_BEFORE, status: 'pending',
})
const kinds = (w: World) => w.f.runSplits.answers.map((a) => a.kind)
/** The first step of a job, for every MR and VR run of the world. */
async function holdSteps(w: World) {
  for (const id of [...w.mrIds, ...(w.vrId ? [w.vrId] : [])]) await holdStep(w.deps, (await findSplitRun(w.f.repos, id))!, w.deps.today())
}

describe('C4 asks while a fill before the split may be unbooked: an MR run with no shares', () => {
  test.each(['stale', 'open'] as const)('a %s buy order dated the day before the split: asked, no auto answer', async (status) => {
    const w = await setup({ mr: [0] })
    await w.f.repos.orderRepo.insertMany([order(w.mrIds[0]!, status)])
    await holdSteps(w)
    expect(kinds(w)).toEqual([])
    expect(w.asked()).toHaveLength(1)
  })

  test.each(['filled', 'cancelled'] as const)('the same order %s: answered by itself', async (status) => {
    const w = await setup({ mr: [0] })
    await w.f.repos.orderRepo.insertMany([order(w.mrIds[0]!, status)])
    await holdSteps(w)
    expect(kinds(w)).toEqual(['auto'])
    expect(w.asked()).toEqual([])
  })

  test('a stale order of an earlier day does not matter', async () => {
    const w = await setup({ mr: [0] })
    await w.f.repos.orderRepo.insertMany([order(w.mrIds[0]!, 'stale', '2026-12-03')])
    await holdSteps(w)
    expect(kinds(w)).toEqual(['auto'])
  })

  test('a pending fill row of the run: asked; another run\'s row does not matter', async () => {
    const w = await setup({ mr: [0, 0] })
    await pendingRow(w, w.mrIds[0]!)
    await holdSteps(w)
    expect(w.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[w.mrIds[1], 'auto']])
    expect(w.asked()).toHaveLength(1)
    expect(w.asked()[0]).toContain(`run #${w.mrIds[0]} `)
  })

  test('the recorder step asks the same way', async () => {
    const w = await setup({ mr: [0, 0], calendar: false })
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await w.f.repos.orderRepo.insertMany([order(w.mrIds[0]!, 'stale')])
    await makeSplitHoldStart(w.deps)(SPLIT, RECORDED)
    expect(w.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[w.mrIds[1], 'auto']])
    expect(w.asked()).toHaveLength(1)
  })
})

describe('C4 asks while a fill before the split may be unbooked: a VR run with no shares', () => {
  const world = () => setup({ vr: true, over: { fetchLastClose: async () => ({ date: DAY_BEFORE, close: 500_000n }) } })

  test('a pending fill row: asked; without one: answered by itself', async () => {
    const waiting = await world()
    await waitingFill(waiting.f, waiting.vrId, 1)
    await holdSteps(waiting)
    expect(kinds(waiting)).toEqual([])
    expect(waiting.asked()).toHaveLength(1)

    const none = await world()
    await holdSteps(none)
    expect(kinds(none)).toEqual(['auto'])
    expect(none.asked()).toEqual([])
  })

  test('an open capture choice: asked (it may be routed to the run)', async () => {
    const w = await world()
    await w.f.repos.captureChoiceRepo.park({ chatId: 'c1', messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: DAY_BEFORE })
    await holdSteps(w)
    expect(kinds(w)).toEqual([])
    expect(w.asked()).toHaveLength(1)
  })

  test('the recorder step asks the same way', async () => {
    const w = await world()
    w.f.cal.rows.length = 0
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await waitingFill(w.f, w.vrId, 1)
    await makeSplitHoldStart(w.deps)(SPLIT, RECORDED)
    expect(kinds(w)).toEqual([])
    expect(w.asked()).toHaveLength(1)
  })
})

describe('a photo pinned to another run does not block the zero-share auto answer', () => {
  const park = (w: World, pinnedRunId: number | null) =>
    w.f.repos.captureChoiceRepo.park({ chatId: 'c1', messageId: 1, pinnedRunId, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: DAY_BEFORE })

  test('MR: a choice pinned to the other run is ignored, one pinned to the run or not pinned asks', async () => {
    const other = await setup({ mr: [0, 0] })
    await park(other, other.mrIds[1]!)
    await holdSteps(other)
    expect(other.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[other.mrIds[0], 'auto']])
    expect(other.asked()).toHaveLength(1)
    expect(other.asked()[0]).toContain(`run #${other.mrIds[1]} `)

    const own = await setup({ mr: [0] })
    await park(own, own.mrIds[0]!)
    await holdSteps(own)
    expect(kinds(own)).toEqual([])
    expect(own.asked()).toHaveLength(1)

    const open = await setup({ mr: [0] })
    await park(open, null)
    await holdSteps(open)
    expect(kinds(open)).toEqual([])
    expect(open.asked()).toHaveLength(1)
  })

  test('VR: a choice pinned to another run is ignored, one pinned to the run asks', async () => {
    const over = { fetchLastClose: async () => ({ date: DAY_BEFORE, close: 500_000n }) }
    const other = await setup({ vr: true, over })
    const elsewhere = await other.f.repos.vrRunRepo.create({
      ...DEFAULT_VR_SETTINGS, cycleDepositCents: 0, ticker: 'TQQQ', name: 'other', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-20',
    })
    expect(elsewhere).not.toBe(other.vrId)
    await park(other, elsewhere)
    await holdSteps(other)
    expect(kinds(other)).toEqual(['auto'])
    expect(other.asked()).toEqual([])

    const own = await setup({ vr: true, over })
    await park(own, own.vrId)
    await holdSteps(own)
    expect(kinds(own)).toEqual([])
    expect(own.asked()).toHaveLength(1)
  })
})
