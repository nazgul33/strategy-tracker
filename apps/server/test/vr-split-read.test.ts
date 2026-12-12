import { describe, expect, test } from 'bun:test'
import { DEFAULT_VR_SETTINGS, type VrFill } from '@st/strategies/value-rebalancing'
import type { RunSplitAnswerRow } from '../src/domain/run-split-types'
import type { VrCashMoveRow, VrCycleRow, VrFillRow, VrRunRow } from '../src/domain/vr/repo-types'
import { cycleFillsThroughAnswers, cycleThroughAnswers, vrSplitsOf } from '../src/domain/vr/split-read'
import { buildVrDetail, ladderOf } from '../src/domain/vr/view'
import { FAKE_CREATED_AT } from './booking-fakes'

const run: VrRunRow = {
  id: 1, strategyKey: 'value-rebalancing', ticker: 'TQQQ', name: 'vr', costPpm: 0, status: 'active', createdAt: FAKE_CREATED_AT,
  ...DEFAULT_VR_SETTINGS, initialVCents: 500_000,
}
const cycle = (o: Partial<VrCycleRow> = {}): VrCycleRow => ({
  id: 1, runId: 1, seq: 1, scheduledStart: '2026-12-01', startDate: '2026-12-01', vCents: 400_000, bandMinCents: 340_000, bandMaxCents: 460_000,
  openShares: 100, openPoolCents: 100_000, buyBudgetCents: 50_000, buyLot: 5, sellLot: 5, prevClose: 400_000n, evalCents: null, poolBeforeCents: null,
  g: 10, formula: 'skill', depositCents: 0, vKept: false, openFillId: 0, createdAt: '2026-12-01 07:30:00', ...o,
})
const answer = (o: Partial<RunSplitAnswerRow> = {}): RunSplitAnswerRow => ({
  id: 1, runId: 1, ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 4, denominator: 1, kind: 'confirmed', sharesAfter: 400, cashInLieuCents: 0,
  sharesBefore: 100, stateBefore: null, createdAt: '2026-12-08 09:00:00', createdAtMs: 0, ...o,
})
const none = answer({ kind: 'none', sharesAfter: null })
const fill = (side: 'buy' | 'sell', shares: number, filledOn: string): VrFill => ({ side, shares, price: 400_000n, feeCents: 0, filledOn })

describe('vrSplitsOf', () => {
  test('every answer but none, auto included; the figures carry over', () => {
    const auto = answer({ id: 3, kind: 'auto', sharesAfter: 0, sharesBefore: 0, effectiveOn: '2026-12-09' })
    expect(vrSplitsOf([answer(), none, auto])).toEqual([
      { effectiveOn: '2026-12-08', sharesAfter: 400, cashInLieuCents: 0 },
      { effectiveOn: '2026-12-09', sharesAfter: 0, cashInLieuCents: 0 },
    ])
    expect(vrSplitsOf([])).toEqual([])
  })
})

describe('cycleThroughAnswers', () => {
  test('a 4-for-1 answer created after the cycle: shares and lots scale up, the previous close down', () => {
    const c = cycleThroughAnswers(cycle(), [answer()])
    expect([c.openShares, c.buyLot, c.sellLot, c.prevClose]).toEqual([400, 20, 20, 100_000n])
  })

  test('V, the band, the Pool and the budget are money and stay', () => {
    const c = cycleThroughAnswers(cycle(), [answer()])
    expect([c.vCents, c.bandMinCents, c.bandMaxCents, c.openPoolCents, c.buyBudgetCents]).toEqual([400_000, 340_000, 460_000, 100_000, 50_000])
  })

  test('an answer created before the cycle, a none answer and no answers leave it as stored', () => {
    const c = cycle({ createdAt: '2026-12-09 07:30:00' })
    expect(cycleThroughAnswers(c, [answer()])).toEqual(c)
    expect(cycleThroughAnswers(cycle(), [none])).toEqual(cycle())
    expect(cycleThroughAnswers(cycle(), [])).toEqual(cycle())
  })

  test('an auto answer (no shares on the day) changes nothing', () => {
    const auto = answer({ kind: 'auto', sharesAfter: 0, sharesBefore: 0 })
    expect(cycleThroughAnswers(cycle(), [auto])).toEqual(cycle())
  })

  test('a reverse split: lots are never below 1, rounded half up', () => {
    const rev = answer({ numerator: 1, denominator: 10, sharesBefore: 100, sharesAfter: 10 })
    const c = cycleThroughAnswers(cycle({ buyLot: 3, sellLot: 4, prevClose: 40_000n }), [rev])
    expect([c.openShares, c.buyLot, c.sellLot, c.prevClose]).toEqual([10, 1, 1, 400_000n])
    expect(cycleThroughAnswers(cycle({ buyLot: 15, sellLot: 25 }), [rev])).toMatchObject({ buyLot: 2, sellLot: 3 })
  })

  test('two answers apply in day order', () => {
    const second = answer({ id: 2, effectiveOn: '2026-12-20', numerator: 1, denominator: 2, sharesBefore: 400, sharesAfter: 200, createdAt: '2026-12-20 09:00:00' })
    const c = cycleThroughAnswers(cycle(), [second, answer()])
    expect([c.openShares, c.buyLot, c.prevClose]).toEqual([200, 10, 200_000n])
  })

  test('a lot the answer cannot scale (sharesAfter above 0 with a before of 0) leaves the cycle alone', () => {
    const odd = answer({ sharesBefore: 0, sharesAfter: 5 })
    expect(cycleThroughAnswers(cycle(), [odd])).toEqual(cycle())
  })
})

describe('cycleFillsThroughAnswers', () => {
  test('fills dated before the answer’s day count shares × n / d half up; the rest as booked', () => {
    const fills = [fill('sell', 2, '2026-12-02'), fill('buy', 1, '2026-12-08'), fill('sell', 3, '2026-12-09')]
    expect(cycleFillsThroughAnswers(fills, cycle(), [answer()]).map((f) => f.shares)).toEqual([8, 1, 3])
  })

  test('a reverse split rounds half up', () => {
    const rev = answer({ numerator: 1, denominator: 10 })
    expect(cycleFillsThroughAnswers([fill('sell', 5, '2026-12-02'), fill('sell', 4, '2026-12-02')], cycle(), [rev]).map((f) => f.shares)).toEqual([1, 0])
  })

  test('an answer created before the cycle, and a none answer, change nothing', () => {
    const fills = [fill('sell', 2, '2026-12-02')]
    expect(cycleFillsThroughAnswers(fills, cycle({ createdAt: '2026-12-09 07:30:00' }), [answer()])).toEqual(fills)
    expect(cycleFillsThroughAnswers(fills, cycle(), [none])).toEqual(fills)
  })
})

describe('ladderOf through an answer', () => {
  const row = (id: number, side: 'buy' | 'sell', shares: number, filledOn: string): VrFillRow =>
    ({ id, runId: 1, side, shares, price: 400_000n, fee: 0, filledOn, source: 'manual', orderPrice: null, orderType: null, orderedShares: null, orderTime: null, createdAt: FAKE_CREATED_AT })

  test('a 4-for-1 after one sell rung of 2 sold before it: the rung is 8 and counts 8 sold', () => {
    const c = cycle({ openShares: 176, buyLot: 3, sellLot: 2, createdAt: '2026-12-01 07:30:00' })
    const a = answer({ sharesBefore: 176, sharesAfter: 704 })
    const whole = ladderOf(c, 704, [], [a])
    expect(whole.sell[0]).toMatchObject({ shares: 8 })
    const after = ladderOf(c, 704, [row(1, 'sell', 2, '2026-12-02')], [a])
    expect(after.sellTotal).toBe(whole.sellTotal)
    expect(after.sell).toEqual(whole.sell.slice(1))
    const old = ladderOf(c, 176, [row(1, 'sell', 2, '2026-12-02')], [])
    expect(old.sell[0]).toMatchObject({ shares: 2 })
    expect(old.sell).toHaveLength(old.sellTotal - 1)
  })

  test('without an answer the ladder is as before', () => {
    const c = cycle({ openShares: 176, buyLot: 3, sellLot: 2 })
    expect(ladderOf(c, 176, [])).toEqual(ladderOf(c, 176, [], []))
  })

  test('a post-split fill counts as booked', () => {
    const c = cycle({ openShares: 176, buyLot: 3, sellLot: 2 })
    const a = answer({ sharesBefore: 176, sharesAfter: 704 })
    const whole = ladderOf(c, 704, [], [a])
    const after = ladderOf(c, 696, [row(1, 'sell', 8, '2026-12-09')], [a])
    expect(after.sell).toEqual(whole.sell.slice(1))
  })
})

describe('buildVrDetail through answers', () => {
  const open: VrCashMoveRow = { id: 1, runId: 1, kind: 'open', amountCents: 1_000_000, movedOn: '2026-11-01', note: null, cycleId: null, createdAt: FAKE_CREATED_AT }
  const buyRow: VrFillRow = { id: 1, runId: 1, side: 'buy', shares: 100, price: 400_000n, fee: 0, filledOn: '2026-11-02', source: 'manual', orderPrice: null, orderType: null, orderedShares: null, orderTime: null, createdAt: FAKE_CREATED_AT }
  const base = { run, fills: [buyRow], moves: [open], cycle: cycle(), lastClose: { date: '2026-12-09', close: 100_000n }, today: '2026-12-10', pendingCount: 0 }

  test('shares, the cycle and the ladder read in the new terms', () => {
    const d = buildVrDetail({ ...base, answers: [answer()] })
    expect(d.books.shares).toBe(400)
    expect(d.books.evalCents).toBe(400 * 1000)
    expect(d.cycle).toMatchObject({ openShares: 400, buyLot: 20, sellLot: 20, prevClose: 100_000n, vCents: 400_000 })
    expect(d.ladder.sell[0]).toMatchObject({ shares: 20 })
  })

  test('answers default to none: the plain books', () => {
    const d = buildVrDetail(base)
    expect(d.books.shares).toBe(100)
    expect(d.cycle).toMatchObject({ openShares: 100, buyLot: 5 })
  })
})
