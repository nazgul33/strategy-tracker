import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { IbParts } from '../src/domain/ib/load'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbRunRow } from '../src/domain/ib/repo-types'
import { cycleViews } from '../src/domain/ib/view'
import type { PriceSplitRow } from '../src/domain/repo-types'

const run = (over: Partial<IbRunRow> = {}): IbRunRow => ({
  id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
  ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null, ...over,
})
const cycle = (over: Partial<IbCycleRow> = {}): IbCycleRow => ({
  id: 1, runId: 1, seq: 1, startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0,
  openFillId: 0, createdAt: 'x', ...over,
})
let seq = 100
const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string): IbFillRow =>
  ({ id: ++seq, runId: 1, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null, dayPart: 'close', createdAt: 'x' })
const split = (effectiveOn: string, numerator: number, denominator: number, source: PriceSplitRow['source'] = 'provider'): PriceSplitRow =>
  ({ ticker: 'TQQQ', effectiveOn, numerator, denominator, source, recordedAt: 'x' })
const answer = (id: number, kind: IbCorrectionRow['kind'], effectiveOn: string, ratioNum: number | null = null, ratioDen: number | null = null): IbCorrectionRow =>
  ({ id, runId: 1, kind, effectiveOn, ratioNum, ratioDen, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: 'x' })
const parts = (over: Partial<IbParts> = {}): IbParts => ({
  run: run(), cycles: [cycle()], fills: [], corrections: [], holds: [], closes: [{ date: '2026-12-04', close: 100_000n, high: null }], priceSplits: [],
  plans: [], cancelled: [], settled: [], assumeBefore: '2026-12-09', bars: [], ...over,
})
/** Cycle 1 bought 9 on 2026-12-07 and sold out on 12-08; cycle 2 runs from 12-09. */
const twoCycles = (over: Partial<IbParts>): IbParts => {
  const f = [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')]
  return parts({ fills: f, cycles: [cycle(), cycle({ id: 2, seq: 2, startDate: '2026-12-09', surplusCents: 900, openFillId: f[1]!.id })], ...over })
}
const dates = (p: IbParts) => cycleViews(p).map((v) => v.laterSplits.map((s) => `${s.effectiveOn}${s.afterClose ? ' after close' : ''}`))

describe('later splits of an ended cycle', () => {
  test('a denied split after an ended cycle is not listed; one answered in the next cycle is', () => {
    const priceSplits = [split('2026-12-10', 2, 1), split('2026-12-11', 3, 1), split('2026-12-15', 1, 10, 'owner')]
    const corrections = [answer(1, 'none', '2026-12-10'), answer(2, 'split', '2026-12-11', 3, 1)]
    expect(dates(twoCycles({ priceSplits }))[0]).toEqual(['2026-12-10', '2026-12-11', '2026-12-15'])
    expect(dates(twoCycles({ priceSplits, corrections }))[0]).toEqual(['2026-12-11', '2026-12-15'])
    // a correction of the first cycle's own, ahead of them, does not decide whose answer 12-11 is
    const own = [answer(3, 'none', '2026-12-08'), ...corrections]
    expect(dates(twoCycles({ priceSplits, corrections: own }))[0]).toEqual(['2026-12-11', '2026-12-15'])
  })

  test('the end-morning split a cycle\'s own answer ended it on is not a later split of that cycle (#244)', () => {
    // Cycle 1 holds 9 shares; a 1-for-10 split dated cycle 2's start rounds them down to none: that answer belongs to cycle 1.
    const f = [fill('buy', 9, 110_000n, '2026-12-07')]
    const p = parts({
      fills: f, cycles: [cycle(), cycle({ id: 2, seq: 2, startDate: '2026-12-09', openFillId: f[0]!.id })],
      priceSplits: [split('2026-12-09', 1, 10), split('2026-12-12', 2, 1)], corrections: [answer(1, 'split', '2026-12-09', 1, 10)],
    })
    expect(dates(p)[0]).toEqual(['2026-12-12'])
    expect(dates({ ...p, corrections: [] })[0]).toEqual(['2026-12-09', '2026-12-12'])
  })
})

describe('later splits of a closed run', () => {
  const priceSplits = [split('2026-12-15', 1, 10, 'owner'), split('2026-12-10', 3, 1), split('2026-12-13', 2, 1), split('2026-12-01', 5, 1)]

  test('the latest cycle lists the splits after the close date with afterClose true; the ended cycle lists the one between its last fill and the close, once each', () => {
    const p = twoCycles({ run: run({ status: 'closed', closedOn: '2026-12-12' }), priceSplits })
    expect(dates(p)).toEqual([['2026-12-10'], ['2026-12-13 after close', '2026-12-15 after close']])
    const [ended, latest] = cycleViews(p)
    expect(ended!.laterSplits).toEqual([{ effectiveOn: '2026-12-10', ratioNum: 3, ratioDen: 1, afterClose: false }])
    expect(latest).toMatchObject({ ended: false, endDate: null })
    expect(ended).toMatchObject({ ended: true, endDate: '2026-12-08' })
    expect(Object.keys(latest!.laterSplits[0]!)).toEqual(['effectiveOn', 'ratioNum', 'ratioDen', 'afterClose'])
    const all = cycleViews(p).flatMap((v) => v.laterSplits.map((s) => s.effectiveOn))
    expect(new Set(all).size).toBe(all.length)
  })

  test('a denied split after the close is not listed, and a split answered inside the latest cycle is not an after-close one', () => {
    const corrections = [answer(1, 'none', '2026-12-13'), answer(2, 'split', '2026-12-15', 1, 10)]
    const p = twoCycles({ run: run({ status: 'closed', closedOn: '2026-12-12' }), priceSplits, corrections })
    expect(dates(p)).toEqual([['2026-12-10'], []])
  })

  test('an ended cycle whose last fill is before the close date, and the next cycle starts after it: the splits after the close are listed on it once, afterClose true', () => {
    const f = [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')]
    const cycles = [cycle(), cycle({ id: 2, seq: 2, startDate: '2026-12-11', surplusCents: 900, openFillId: f[1]!.id })]
    const p = parts({
      run: run({ status: 'closed', closedOn: '2026-12-09' }), fills: f, cycles,
      priceSplits: [split('2026-12-09', 2, 1), split('2026-12-10', 3, 1), split('2026-12-13', 2, 1), split('2026-12-15', 1, 10, 'owner')],
    })
    expect(dates(p)).toEqual([['2026-12-09', '2026-12-10 after close', '2026-12-13 after close', '2026-12-15 after close'], []])
    const all = cycleViews(p).flatMap((v) => v.laterSplits.map((s) => s.effectiveOn))
    expect(new Set(all).size).toBe(all.length)
  })

  test('a cycle that starts after the close date lists none; a closed run with no date, and an active one, read as before', () => {
    const closedEarly = twoCycles({ run: run({ status: 'closed', closedOn: '2026-12-08' }), priceSplits })
    expect(dates(closedEarly)).toEqual([['2026-12-10 after close', '2026-12-13 after close', '2026-12-15 after close'], []])
    const asToday = [['2026-12-10', '2026-12-13', '2026-12-15'], []]
    expect(dates(twoCycles({ run: run({ status: 'closed', closedOn: null }), priceSplits }))).toEqual(asToday)
    expect(dates(twoCycles({ priceSplits }))).toEqual(asToday)
  })
})
