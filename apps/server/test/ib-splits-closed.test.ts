import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { bookedSliceOf, type IbParts } from '../src/domain/ib/load'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbRunRow } from '../src/domain/ib/repo-types'
import { closedOnOf } from '../src/domain/ib/closed'
import { priceSplitsOf, splitStates } from '../src/domain/ib/splits'
import type { PriceSplitRow } from '../src/domain/repo-types'

const C = '2026-12-09'
const NEXT = '2026-12-10'
const run: IbRunRow = {
  id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
  ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null,
}
const closedRun: IbRunRow = { ...run, status: 'closed', closedOn: C }
const cycle: IbCycleRow = {
  id: 1, runId: 1, seq: 1, startDate: '2026-12-01', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0,
  openFillId: 0, createdAt: 'x',
}
const buy: IbFillRow =
  { id: 1, runId: 1, side: 'buy', shares: 10, price: 1_000_000n, fee: 0, filledOn: '2026-12-02', source: 'manual', orderKind: null, orderPrice: null, dayPart: 'close', createdAt: 'x' }
const recorded = (effectiveOn: string, over: Partial<PriceSplitRow> = {}): PriceSplitRow =>
  ({ ticker: 'TQQQ', effectiveOn, numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x', ...over })
const correction = (id: number, kind: IbCorrectionRow['kind'], effectiveOn: string, over: Partial<IbCorrectionRow> = {}): IbCorrectionRow =>
  ({ id, runId: 1, kind, effectiveOn, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: 'x', ...over })
const parts = (r: IbRunRow, priceSplits: PriceSplitRow[], corrections: IbCorrectionRow[] = []): IbParts => ({
  run: r, cycles: [cycle], fills: [buy], corrections, holds: [], closes: [], priceSplits, plans: [], cancelled: [], settled: [], assumeBefore: '2026-12-11', bars: [],
})
const readings = (p: IbParts) => ({
  states: splitStates(p, p.corrections), priceSplits: priceSplitsOf(p.priceSplits, p.corrections, closedOnOf(p.run)), slice: bookedSliceOf(p, cycle),
})

describe('a closed run and the splits dated after its close', () => {
  test('an unanswered provider split dated C+1: not in splitStates, denied in priceSplitsOf, no assumed correction', () => {
    const r = readings(parts(closedRun, [recorded(NEXT)]))
    expect(r.states).toEqual([])
    expect(r.priceSplits).toEqual([{ effectiveOn: NEXT, ratioNum: 2, ratioDen: 1, adjusted: true, denied: true }])
    expect(r.slice.corrections).toEqual([])
    expect(r.slice.priceSplits).toEqual(r.priceSplits)
  })

  test('the same split dated C: assumed as today (C2)', () => {
    const r = readings(parts(closedRun, [recorded(C)]))
    expect(r.states).toMatchObject([{ effectiveOn: C, answer: null, correctionId: null }])
    expect(r.priceSplits).toEqual([{ effectiveOn: C, ratioNum: 2, ratioDen: 1, adjusted: true, denied: false }])
    expect(r.slice.corrections).toEqual([{ id: expect.any(Number), kind: 'split', effectiveOn: C, ratioNum: 2, ratioDen: 1 }])
    expect(r.slice.corrections[0]!.id).toBeLessThan(0)
  })

  test("an owner's split dated C+1: the same as the provider's", () => {
    const r = readings(parts(closedRun, [recorded(NEXT, { source: 'owner' })]))
    expect(r.states).toEqual([])
    expect(r.priceSplits).toEqual([{ effectiveOn: NEXT, ratioNum: 2, ratioDen: 1, adjusted: false, denied: true }])
    expect(r.slice.corrections).toEqual([])
  })

  test('an answered split dated C+1 (split, then none): splitStates and priceSplitsOf as today', () => {
    const answeredSplit = [correction(3, 'split', NEXT, { ratioNum: 2, ratioDen: 1 })]
    const split = readings(parts(closedRun, [recorded(NEXT)], answeredSplit))
    expect(split.states).toMatchObject([{ effectiveOn: NEXT, answer: 'split', correctionId: 3 }])
    expect(split.priceSplits).toMatchObject([{ effectiveOn: NEXT, denied: false }])
    const none = readings(parts(closedRun, [recorded(NEXT)], [...answeredSplit, correction(5, 'none', NEXT)]))
    expect(none.states).toMatchObject([{ effectiveOn: NEXT, answer: 'none', correctionId: 5 }])
    expect(none.priceSplits).toMatchObject([{ effectiveOn: NEXT, denied: true }])
    const today = readings(parts({ ...closedRun, closedOn: null }, [recorded(NEXT)], [...answeredSplit, correction(5, 'none', NEXT)]))
    expect(none.states).toEqual(today.states)
    expect(none.priceSplits).toEqual(today.priceSplits)
  })

  test('an active and a paused run with the same splits: splitStates and priceSplitsOf deep-equal the closedOn-null reading (C5)', () => {
    const splits = [recorded(C), recorded(NEXT, { source: 'owner' })]
    const answers = [correction(4, 'none', NEXT)]
    for (const withAnswers of [[], answers]) {
      const base = readings(parts(run, splits, withAnswers))
      for (const status of ['active', 'paused'] as const) {
        const r = readings(parts({ ...run, status, closedOn: C }, splits, withAnswers))
        expect(r.states).toEqual(base.states)
        expect(r.priceSplits).toEqual(base.priceSplits)
        expect(r.slice).toEqual(base.slice)
      }
    }
    expect(readings(parts(run, splits)).states).toHaveLength(2)
  })

  test('a closed run with closedOn null: unchanged from today', () => {
    const splits = [recorded(C), recorded(NEXT)]
    const base = readings(parts(run, splits))
    const r = readings(parts({ ...run, status: 'closed', closedOn: null }, splits))
    expect(r.states).toEqual(base.states)
    expect(r.priceSplits).toEqual(base.priceSplits)
    expect(r.slice).toEqual(base.slice)
    expect(r.states).toHaveLength(2)
  })
})
