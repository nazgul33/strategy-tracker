import { describe, expect, test } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { NewOrder, OrderStatus } from '../src/domain/repo-types'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { openSplitEvents } from '../src/wire/split-events'
import { setup, type World } from './split-morning-fixture'
import { waitingFill } from './vr-day-fixture'

// C4 asks, instead of answering by itself, while a run with no shares may have a fill before the split that is not booked yet.
const DAY_BEFORE = '2026-12-04' // the last trading day before the split's day (Monday 2026-12-07)
const order = (runId: number, status: OrderStatus, tradeDate = DAY_BEFORE): NewOrder =>
  ({ runId, tradeDate, kind: 'buy_loc', bucketIdx: 0, limitPrice: 40_000n, shares: 2, status })
const pendingRow = (w: World, runId: number) => w.f.repos.pendingRepo.insert({
  runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'SOXL', shares: 2, price: 40_000n, fee: null, filledOn: DAY_BEFORE, status: 'pending',
})
const kinds = (w: World) => w.f.runSplits.answers.map((a) => a.kind)
/** The runs whose split is left for the owner to answer. */
const asked = (w: World) => w.f.splitEvents.events.filter((e) => e.closedAt === null).map((e) => e.runId)
/** The split events of the ticker, opened as the recorder and every morning job open them. */
const findSplits = (w: World) => openSplitEvents(pauseDepsOf(w.deps), 'SOXL')

describe('C4 asks while a fill before the split may be unbooked: an MR run with no shares', () => {
  test.each(['stale', 'open'] as const)('a %s buy order dated the day before the split: asked, no auto answer', async (status) => {
    const w = await setup({ mr: [0] })
    await w.f.repos.orderRepo.insertMany([order(w.mrIds[0]!, status)])
    await findSplits(w)
    expect(kinds(w)).toEqual([])
    expect(asked(w)).toHaveLength(1)
  })

  test.each(['filled', 'cancelled'] as const)('the same order %s: answered by itself', async (status) => {
    const w = await setup({ mr: [0] })
    await w.f.repos.orderRepo.insertMany([order(w.mrIds[0]!, status)])
    await findSplits(w)
    expect(kinds(w)).toEqual(['auto'])
    expect(asked(w)).toEqual([])
  })

  test('a stale order of an earlier day does not matter', async () => {
    const w = await setup({ mr: [0] })
    await w.f.repos.orderRepo.insertMany([order(w.mrIds[0]!, 'stale', '2026-12-03')])
    await findSplits(w)
    expect(kinds(w)).toEqual(['auto'])
  })

  test('a pending fill row of the run: asked; another run\'s row does not matter', async () => {
    const w = await setup({ mr: [0, 0] })
    await pendingRow(w, w.mrIds[0]!)
    await findSplits(w)
    expect(w.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[w.mrIds[1], 'auto']])
    expect(asked(w)).toEqual([w.mrIds[0]])
  })
})

describe('C4 asks while a fill before the split may be unbooked: a VR run with no shares', () => {
  const world = () => setup({ vr: true, over: { fetchLastClose: async () => ({ date: DAY_BEFORE, close: 500_000n }) } })

  test('a pending fill row: asked; without one: answered by itself', async () => {
    const waiting = await world()
    await waitingFill(waiting.f, waiting.vrId, 1)
    await findSplits(waiting)
    expect(kinds(waiting)).toEqual([])
    expect(asked(waiting)).toHaveLength(1)

    const none = await world()
    await findSplits(none)
    expect(kinds(none)).toEqual(['auto'])
    expect(asked(none)).toEqual([])
  })

  test('an open capture choice: asked (it may be routed to the run)', async () => {
    const w = await world()
    await w.f.repos.captureChoiceRepo.park({ chatId: 'c1', messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: DAY_BEFORE })
    await findSplits(w)
    expect(kinds(w)).toEqual([])
    expect(asked(w)).toHaveLength(1)
  })
})

describe('a photo pinned to another run does not block the zero-share auto answer', () => {
  const park = (w: World, pinnedRunId: number | null) =>
    w.f.repos.captureChoiceRepo.park({ chatId: 'c1', messageId: 1, pinnedRunId, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: DAY_BEFORE })

  test('MR: a choice pinned to the other run is ignored, one pinned to the run or not pinned asks', async () => {
    const other = await setup({ mr: [0, 0] })
    await park(other, other.mrIds[1]!)
    await findSplits(other)
    expect(other.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[other.mrIds[0], 'auto']])
    expect(asked(other)).toEqual([other.mrIds[1]])

    const own = await setup({ mr: [0] })
    await park(own, own.mrIds[0]!)
    await findSplits(own)
    expect(kinds(own)).toEqual([])
    expect(asked(own)).toHaveLength(1)

    const open = await setup({ mr: [0] })
    await park(open, null)
    await findSplits(open)
    expect(kinds(open)).toEqual([])
    expect(asked(open)).toHaveLength(1)
  })

  test('VR: a choice pinned to another run is ignored, one pinned to the run asks', async () => {
    const over = { fetchLastClose: async () => ({ date: DAY_BEFORE, close: 500_000n }) }
    const other = await setup({ vr: true, over })
    const elsewhere = await other.f.repos.vrRunRepo.create({
      ...DEFAULT_VR_SETTINGS, cycleDepositCents: 0, ticker: 'TQQQ', name: 'other', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-20',
    })
    expect(elsewhere).not.toBe(other.vrId)
    await park(other, elsewhere)
    await findSplits(other)
    expect(kinds(other)).toEqual(['auto'])
    expect(asked(other)).toEqual([])

    const own = await setup({ vr: true, over })
    await park(own, own.vrId)
    await findSplits(own)
    expect(kinds(own)).toEqual([])
    expect(asked(own)).toHaveLength(1)
  })
})
