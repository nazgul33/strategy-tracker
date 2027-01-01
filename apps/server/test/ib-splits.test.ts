import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, ibBooks } from '@st/strategies/infinite-buying'
import { ensureCycle } from '../src/domain/ib/cycles'
import { loadIbParts, type IbParts } from '../src/domain/ib/load'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbRunRow } from '../src/domain/ib/repo-types'
import { sliceOf } from '../src/domain/ib/slice'
import { assumedSplitViews, type IbAssumedSplitView } from '../src/domain/ib/split-views'
import { assumedCorrections, splitStates } from '../src/domain/ib/splits'
import type { PriceSplitRow } from '../src/domain/repo-types'
import { makeFakes } from './http-fakes'

const SPLIT_DAY = '2026-12-08'
const run: IbRunRow = {
  id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
  ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null,
}
const cycle = (over: Partial<IbCycleRow> = {}): IbCycleRow => ({
  id: 1, runId: 1, seq: 1, startDate: '2026-12-01', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0,
  openFillId: 0, createdAt: 'x', ...over,
})
const fill = (id: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string): IbFillRow =>
  ({ id, runId: 1, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null, dayPart: 'close', createdAt: 'x' })
const recorded = (over: Partial<PriceSplitRow> = {}): PriceSplitRow =>
  ({ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x', ...over })
const correction = (id: number, kind: IbCorrectionRow['kind'], effectiveOn: string, over: Partial<IbCorrectionRow> = {}): IbCorrectionRow =>
  ({ id, runId: 1, kind, effectiveOn, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: 'x', ...over })
const splitAnswer = (id: number, effectiveOn = SPLIT_DAY) => correction(id, 'split', effectiveOn, { ratioNum: 2, ratioDen: 1 })

/** 10 shares bought at 100.0000 on 2026-12-02 and a 2-for-1 split recorded for 2026-12-08. */
const parts = (over: Partial<IbParts> = {}): IbParts => ({
  run, cycles: [cycle()], fills: [fill(1, 'buy', 10, 1_000_000n, '2026-12-02')], corrections: [], holds: [], closes: [], priceSplits: [recorded()],
  plans: [], cancelled: [], settled: [], assumeBefore: '2026-12-09', bars: [], ...over,
})
function books(p: IbParts, morning?: string, of: IbCycleRow = p.cycles.at(-1)!) {
  const slice = sliceOf(p, of)
  return ibBooks(slice.cycle, slice.fills, slice.corrections, morning)
}
const states = (p: IbParts) => splitStates(p, p.corrections)
const latestSlice = (p: IbParts) => sliceOf(p, p.cycles.at(-1)!)

describe('an assumed split', () => {
  test('an unanswered split is assumed: 20 shares at 50.0000 from the split day', () => {
    const p = parts()
    expect(books(p)).toMatchObject({ shares: 20, avg: 500_000n, cashCents: 100_000 })
    expect(books(p, '2026-12-07')).toMatchObject({ shares: 10, avg: 1_000_000n })
    expect(books(p, SPLIT_DAY)).toMatchObject({ shares: 20, avg: 500_000n })
    expect(states(p)).toEqual([{ effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1, source: 'provider', answer: null, correctionId: null, ratioMismatch: false, answerRatio: null }])
    const { corrections, priceSplits } = latestSlice(p)
    expect(corrections).toEqual([{ id: expect.any(Number), kind: 'split', effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1 }])
    expect(corrections[0]!.id).toBeLessThan(0)
    expect(priceSplits).toEqual([{ effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1, adjusted: true, denied: false }])
  })

  test('a split answer gives the same books and is no longer assumed', () => {
    const p = parts({ corrections: [splitAnswer(7)] })
    expect(books(p)).toEqual(books(parts()))
    expect(books(p, '2026-12-07')).toEqual(books(parts(), '2026-12-07'))
    expect(states(p)).toMatchObject([{ answer: 'split', correctionId: 7 }])
    expect(assumedCorrections(states(p))).toEqual([])
    expect(latestSlice(p).corrections.map((c) => c.id)).toEqual([7])
    expect(latestSlice(p).priceSplits).toMatchObject([{ denied: false }])
  })

  test('a manual answer replaces the assumption with its numbers', () => {
    const p = parts({ corrections: [correction(7, 'manual', SPLIT_DAY, { shares: 21, avgPrice: 480_000n })] })
    expect(books(p)).toMatchObject({ shares: 21, avg: 480_000n })
    expect(states(p)).toMatchObject([{ answer: 'manual', correctionId: 7 }])
    expect(latestSlice(p).corrections.map((c) => c.id)).toEqual([7])
    expect(latestSlice(p).priceSplits).toMatchObject([{ denied: false }])
  })

  test('a none answer denies it: books unchanged, price split denied', () => {
    const p = parts({ corrections: [correction(7, 'none', SPLIT_DAY)] })
    expect(books(p)).toMatchObject({ shares: 10, avg: 1_000_000n })
    expect(states(p)).toMatchObject([{ answer: 'none', correctionId: 7 }])
    expect(latestSlice(p).corrections.map((c) => c.id)).toEqual([7])
    expect(latestSlice(p).priceSplits[0]!.denied).toBe(true)
    expect(latestSlice(p).priceSplits).toEqual([{ effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1, adjusted: true, denied: true }])
  })

  test('the newest of two answers on the day counts', () => {
    const accepted = parts({ corrections: [correction(3, 'none', SPLIT_DAY), splitAnswer(5)] })
    expect(states(accepted)).toMatchObject([{ answer: 'split', correctionId: 5 }])
    expect(latestSlice(accepted).priceSplits).toMatchObject([{ denied: false }])
    expect(books(accepted)).toMatchObject({ shares: 20, avg: 500_000n })
    const denied = parts({ corrections: [correction(3, 'manual', SPLIT_DAY, { shares: 21, avgPrice: 480_000n }), correction(5, 'none', SPLIT_DAY)] })
    expect(states(denied)).toMatchObject([{ answer: 'none', correctionId: 5 }])
    expect(latestSlice(denied).priceSplits).toMatchObject([{ denied: true }])
    expect(latestSlice(denied).corrections.every((c) => c.id > 0)).toBe(true)
  })

  test('a split answer with another ratio than the recorded one is a mismatch; the same ratio not in lowest terms is not', () => {
    const answered = (ratioNum: number, ratioDen: number, split: Partial<PriceSplitRow> = {}) =>
      states(parts({ priceSplits: [recorded(split)], corrections: [correction(7, 'split', SPLIT_DAY, { ratioNum, ratioDen })] }))
    expect(answered(2, 1)).toMatchObject([{ answer: 'split', ratioMismatch: false }])
    expect(answered(3, 2)).toMatchObject([{ answer: 'split', ratioNum: 2, ratioDen: 1, ratioMismatch: true }])
    expect(answered(1, 2)).toMatchObject([{ ratioMismatch: true }])
    expect(answered(6, 4, { numerator: 3, denominator: 2 })).toMatchObject([{ answer: 'split', ratioMismatch: false }])
    expect(answered(3, 2, { numerator: 3, denominator: 2, source: 'owner' })).toMatchObject([{ ratioMismatch: false }])
    // only the answer that counts is compared, and only a split answer has a ratio
    const newest = parts({ corrections: [correction(3, 'split', SPLIT_DAY, { ratioNum: 3, ratioDen: 2 }), splitAnswer(5)] })
    expect(states(newest)).toMatchObject([{ correctionId: 5, ratioMismatch: false }])
    const manual = correction(7, 'manual', SPLIT_DAY, { shares: 21, avgPrice: 480_000n })
    for (const answer of [manual, correction(7, 'none', SPLIT_DAY)]) expect(states(parts({ corrections: [answer] }))).toMatchObject([{ ratioMismatch: false }])
  })

  test('a cash correction on the day, or an answer dated another day, does not answer it', () => {
    const p = parts({ corrections: [splitAnswer(3, '2026-12-07'), correction(4, 'none', '2026-12-09'), correction(9, 'cash', SPLIT_DAY, { amountCents: 100 })] })
    expect(states(p)).toMatchObject([{ answer: null, correctionId: null }])
    expect(latestSlice(p).priceSplits).toMatchObject([{ denied: false }])
    expect(latestSlice(p).corrections.filter((c) => c.id < 0)).toHaveLength(1)
  })

  test('a split before the latest cycle\'s start is neither assumed nor listed', () => {
    const p = parts({ priceSplits: [recorded({ effectiveOn: '2026-11-30' })] })
    expect(states(p)).toEqual([])
    expect(latestSlice(p).corrections).toEqual([])
    expect(books(p)).toMatchObject({ shares: 10, avg: 1_000_000n })
    expect(latestSlice(p).priceSplits).toEqual([{ effectiveOn: '2026-11-30', ratioNum: 2, ratioDen: 1, adjusted: true, denied: false }])
  })

  test('a split on the cycle\'s first day with no shares is assumed and harmless', () => {
    const first = [recorded({ effectiveOn: '2026-12-01' })]
    const empty = parts({ fills: [], priceSplits: first })
    expect(states(empty)).toMatchObject([{ effectiveOn: '2026-12-01', answer: null }])
    expect(latestSlice(empty).corrections).toHaveLength(1)
    expect(books(empty)).toMatchObject({ shares: 0, avg: 0n, cashCents: 200_000 })
    expect(books(empty, '2026-12-01')).toMatchObject({ shares: 0, avg: 0n })
    expect(books(parts({ priceSplits: first }))).toMatchObject({ shares: 10, avg: 1_000_000n })
  })

  test('an earlier cycle is never given an assumed split', () => {
    const fills = [fill(1, 'buy', 10, 1_000_000n, '2026-12-02'), fill(2, 'sell', 10, 1_100_000n, '2026-12-08'), fill(3, 'buy', 4, 500_000n, '2026-12-09')]
    const first = cycle()
    const second = cycle({ id: 2, seq: 2, startDate: '2026-12-09', openFillId: 2 })
    const p = parts({ fills, cycles: [first, second], priceSplits: [recorded(), recorded({ effectiveOn: '2026-12-10' })] })
    expect(states(p).map((s) => s.effectiveOn)).toEqual(['2026-12-10'])
    expect(sliceOf(p, first).corrections).toEqual([])
    expect(books(p, undefined, first)).toMatchObject({ shares: 0, sells: 1 })
    expect(sliceOf(p, second).corrections).toMatchObject([{ kind: 'split', effectiveOn: '2026-12-10' }])
    expect(books(p)).toMatchObject({ shares: 8, avg: 250_000n })
    expect(sliceOf(p, first).priceSplits).toEqual(sliceOf(p, second).priceSplits)
    expect(sliceOf(p, first).priceSplits.map((s) => s.effectiveOn)).toEqual([SPLIT_DAY, '2026-12-10'])
  })

  test('a 3-for-2 split of 5 shares is assumed as 7 shares', () => {
    const p = parts({ fills: [fill(1, 'buy', 5, 900_000n, '2026-12-02')], priceSplits: [recorded({ numerator: 3, denominator: 2 })] })
    expect(books(p)).toMatchObject({ shares: 7, avg: 600_000n })
    expect(states(p)).toMatchObject([{ ratioNum: 3, ratioDen: 2 }])
  })

  test('an owner\'s split is assumed like a provider\'s, and its price split is not adjusted', () => {
    const p = parts({ priceSplits: [recorded({ source: 'owner' })] })
    expect(books(p)).toEqual(books(parts()))
    expect(states(p)).toMatchObject([{ source: 'owner', answer: null }])
    expect(latestSlice(p).priceSplits).toEqual([{ effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1, adjusted: false, denied: false }])
  })

  test('two unanswered splits are both assumed, oldest first, under different negative ids', () => {
    const p = parts({ priceSplits: [recorded({ effectiveOn: '2026-12-10', numerator: 3, denominator: 2 }), recorded()] })
    expect(states(p).map((s) => s.effectiveOn)).toEqual([SPLIT_DAY, '2026-12-10'])
    const ids = latestSlice(p).corrections.map((c) => c.id)
    expect(ids.every((id) => id < 0)).toBe(true)
    expect(new Set(ids).size).toBe(2)
    expect(books(p)).toMatchObject({ shares: 30, avg: 333_333n })
    const answered = parts({ priceSplits: p.priceSplits, corrections: [splitAnswer(7)] })
    expect(latestSlice(answered).corrections.filter((c) => c.id < 0)).toMatchObject([{ effectiveOn: '2026-12-10', ratioNum: 3, ratioDen: 2 }])
    expect(books(answered)).toEqual(books(p))
  })

  test('sliceOf reads the correction rows it is handed, for a would-be write', () => {
    const p = parts()
    const wouldBe = sliceOf(p, p.cycles[0]!, [correction(Number.MAX_SAFE_INTEGER, 'none', SPLIT_DAY)])
    expect(wouldBe.corrections.map((c) => c.kind)).toEqual(['none'])
    expect(wouldBe.priceSplits).toMatchObject([{ denied: true }])
    expect(ibBooks(wouldBe.cycle, wouldBe.fills, wouldBe.corrections)).toMatchObject({ shares: 10, avg: 1_000_000n })
    expect(latestSlice(p).corrections.map((c) => c.kind)).toEqual(['split'])
  })

  test('the recorded splits of the run\'s ticker are loaded with its parts, so the replay assumes them too', async () => {
    const f = makeFakes()
    const id = await f.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 200_000), ticker: 'TQQQ', name: 'ib', costPpm: 0, startDate: '2026-12-01' })
    await f.repos.ibFillRepo.insert({ runId: id, side: 'buy', shares: 10, price: 1_000_000n, fee: 0, filledOn: '2026-12-02', source: 'manual', orderKind: null, orderPrice: null })
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 }, [])
    await f.repos.priceSplitRepo.record({ ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 3, denominator: 1 }, [])
    const stored = (await f.repos.ibRunRepo.get(id))!
    const loaded = await loadIbParts(stored, f.repos, '2026-12-09')
    expect(loaded.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1, source: 'provider' }])
    expect(books(loaded)).toMatchObject({ shares: 20, avg: 500_000n })
    expect((await ensureCycle(stored, f.repos, '2026-12-07')).morning.books).toMatchObject({ shares: 10, avg: 1_000_000n })
    expect((await ensureCycle(stored, f.repos, '2026-12-09')).morning.books).toMatchObject({ shares: 20, avg: 500_000n })
    expect(f.ib.corrections).toEqual([])
  })
})

describe('assumedSplitViews', () => {
  const views = (p: IbParts, of: IbCycleRow = p.cycles.at(-1)!) => assumedSplitViews(p, of)
  const view: IbAssumedSplitView = { effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 10, avgBefore: 1_000_000n, shares: 20, avg: 500_000n }

  test('an unanswered split comes with the books of its morning without and with it', () => {
    expect(views(parts())).toEqual([view])
    expect(views(parts({ priceSplits: [recorded({ source: 'owner' })] }))).toEqual([{ ...view, source: 'owner' }])
  })

  test('fills dated on the split day or later are in neither side', () => {
    const fills = [fill(1, 'buy', 10, 1_000_000n, '2026-12-02'), fill(2, 'buy', 4, 400_000n, SPLIT_DAY), fill(3, 'sell', 6, 600_000n, '2026-12-09')]
    expect(views(parts({ fills }))).toEqual([view])
  })

  test('an answered split is not listed, whatever the answer', () => {
    const manual = correction(7, 'manual', SPLIT_DAY, { shares: 21, avgPrice: 480_000n })
    for (const answer of [splitAnswer(7), manual, correction(7, 'none', SPLIT_DAY)]) expect(views(parts({ corrections: [answer] }))).toEqual([])
  })

  test('a run with no shares on the split morning has no average on either side', () => {
    const flat = { ...view, effectiveOn: '2026-12-01', sharesBefore: 0, avgBefore: null, shares: 0, avg: null }
    expect(views(parts({ fills: [], priceSplits: [recorded({ effectiveOn: '2026-12-01' })] }))).toEqual([flat])
    expect(views(parts({ priceSplits: [recorded({ effectiveOn: '2026-12-01' })] }))).toEqual([flat])
  })

  test('a reverse split that takes the last share leaves no average after it', () => {
    const p = parts({ priceSplits: [recorded({ numerator: 1, denominator: 20 })] })
    expect(views(p)).toEqual([{ ...view, ratioNum: 1, ratioDen: 20, shares: 0, avg: null }])
  })

  test('each of two unanswered splits is measured on top of the other, and of a stored correction', () => {
    const later = recorded({ effectiveOn: '2026-12-10', numerator: 3, denominator: 2 })
    const p = parts({ priceSplits: [later, recorded()] })
    expect(views(p)).toEqual([view, { effectiveOn: '2026-12-10', ratioNum: 3, ratioDen: 2, source: 'provider', sharesBefore: 20, avgBefore: 500_000n, shares: 30, avg: 333_333n }])
    const fixed = parts({ corrections: [correction(7, 'manual', '2026-12-04', { shares: 12, avgPrice: 900_000n })] })
    expect(views(fixed)).toEqual([{ ...view, sharesBefore: 12, avgBefore: 900_000n, shares: 24, avg: 450_000n }])
  })

  test('only the latest cycle has any', () => {
    const fills = [fill(1, 'buy', 10, 1_000_000n, '2026-12-02'), fill(2, 'sell', 10, 1_100_000n, '2026-12-08'), fill(3, 'buy', 4, 500_000n, '2026-12-09')]
    const first = cycle()
    const second = cycle({ id: 2, seq: 2, startDate: '2026-12-09', openFillId: 2 })
    const p = parts({ fills, cycles: [first, second], priceSplits: [recorded(), recorded({ effectiveOn: '2026-12-10' })] })
    expect(views(p, first)).toEqual([])
    expect(views(p, second)).toEqual([{ effectiveOn: '2026-12-10', ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 4, avgBefore: 500_000n, shares: 8, avg: 250_000n }])
  })
})
