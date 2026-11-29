import { describe, test, expect } from 'bun:test'
import { formatT, ibReplay } from '@st/strategies/infinite-buying'
import type { IbClose, IbCorrection, IbCycleParams, IbFill, IbHold, IbPriceSplit } from '@st/strategies/infinite-buying'

const cycle: IbCycleParams = { startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000 }

let seq = 0
const buy = (shares: number, price: bigint, filledOn: string, feeCents = 0): IbFill => ({ id: ++seq, side: 'buy', shares, price, feeCents, filledOn })
const sell = (shares: number, price: bigint, filledOn: string, feeCents = 0): IbFill => ({ id: ++seq, side: 'sell', shares, price, feeCents, filledOn })
const close = (date: string, c: bigint): IbClose => ({ date, close: c })

interface Opts { corrections?: IbCorrection[]; holds?: IbHold[]; closes?: IbClose[]; cycle?: IbCycleParams; priceSplits?: IbPriceSplit[] }
const run = (fills: IbFill[], target: string, o: Opts = {}) =>
  ibReplay({ cycle: o.cycle ?? cycle, fills, corrections: o.corrections ?? [], holds: o.holds ?? [], closes: o.closes ?? [], priceSplits: o.priceSplits, target })

const byCash = () => [buy(190, 100_000n, '2026-12-07', 500)]
const byT = () => [buy(191, 100_000n, '2026-12-07')]
const exitCloses = [close('2026-12-07', 80_000n), close('2026-12-08', 84_000n), close('2026-12-09', 86_000n)]

const splitCorr: IbCorrection[] = [{ id: 1, kind: 'split', effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1 }]
const priceSplit = (o: Partial<IbPriceSplit> = {}): IbPriceSplit => ({ effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1, adjusted: true, denied: false, ...o })
const adjustedCloses = [close('2026-12-07', 50_000n), close('2026-12-08', 52_000n), close('2026-12-09', 53_000n)]
const tradedCloses = [close('2026-12-07', 100_000n), close('2026-12-08', 104_000n), close('2026-12-09', 53_000n)]

describe('ib replay', () => {
  test('nothing held is a first buy', () => {
    const m = run([], '2026-12-07')
    expect(m).toMatchObject({ kind: 'first-buy', mode: 'normal', date: '2026-12-07' })
    expect(m.t).toEqual({ num: 0n, den: 1n })
  })
  test('the half-way line is T = N / 2', () => {
    const lo = run([buy(99, 100_000n, '2026-12-07')], '2026-12-08')
    expect(lo.kind).toBe('first-half')
    expect(formatT(lo.t)).toBe('9.900')
    expect(run([buy(100, 100_000n, '2026-12-07')], '2026-12-08').kind).toBe('second-half')
  })
  test('entry by cash', () => {
    const m = run(byCash(), '2026-12-08')
    expect(m).toMatchObject({ kind: 'reverse', mode: 'reverse', reverseDay: 1, reverseReason: 'cash', reverseEnteredOn: '2026-12-08' })
    expect(formatT(m.t)).toBe('19.000')
  })
  test('entry by T', () => {
    expect(run(byT(), '2026-12-08')).toMatchObject({ kind: 'reverse', reverseReason: 't', reverseDay: 1 })
  })
  test('a cash correction moves the trigger', () => {
    const corr: IbCorrection[] = [{ id: 1, kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1_000 }]
    expect(run(byCash(), '2026-12-08', { corrections: corr }).kind).toBe('second-half')
  })
  test('exit needs both the price test and T', () => {
    const o = { closes: exitCloses }
    expect(run(byCash(), '2026-12-09', o)).toMatchObject({ kind: 'reverse', reverseDay: 2 })
    expect(run(byCash(), '2026-12-10', o)).toMatchObject({ kind: 'second-half', returned: true, reverseDay: 0, mode: 'normal', reverseReason: null, reverseEnteredOn: null })
    expect(run(byT(), '2026-12-10', o)).toMatchObject({ kind: 'reverse', reverseDay: 3 })
  })
  test('after a return the cash test is off; a T breach re-enters', () => {
    const closes = [...exitCloses, close('2026-12-10', 86_000n)]
    const fills = byCash()
    expect(run(fills, '2026-12-11', { closes }).kind).toBe('second-half')
    const again = run([...fills, buy(2, 100_000n, '2026-12-10')], '2026-12-11', { closes })
    expect(again).toMatchObject({ kind: 'reverse', reverseReason: 't', reverseDay: 1, returned: true })
  })
  test('held days do not count', () => {
    const closes = [close('2026-12-07', 80_000n), close('2026-12-08', 80_000n), close('2026-12-09', 80_000n), close('2026-12-10', 80_000n)]
    const o = { closes, holds: [{ fromDate: '2026-12-09', toDate: '2026-12-10' }] }
    expect(run(byCash(), '2026-12-09', o)).toMatchObject({ kind: 'held', reverseDay: 1 })
    expect(run(byCash(), '2026-12-10', o)).toMatchObject({ kind: 'reverse', reverseDay: 2 })
    expect(run(byCash(), '2026-12-11', { closes, holds: [{ fromDate: '2026-12-09', toDate: null }] }).kind).toBe('held')
  })
  test('a late fill changes later days', () => {
    expect(run(byT(), '2026-12-10', { closes: exitCloses }).reverseDay).toBe(3)
    const fills = [...byT(), sell(20, 90_000n, '2026-12-08')]
    expect(run(fills, '2026-12-10', { closes: exitCloses }).kind).toBe('second-half')
  })
  test('a missing close in reverse mode warns', () => {
    const m = run(byCash(), '2026-12-09', { closes: [close('2026-12-07', 80_000n)] })
    expect(m.kind).toBe('reverse')
    expect(m.lastClose).toBeNull()
    expect(m.warnings).toContain('missing-close')
  })
  test('a split adjusts the books and the stored closes as of the day', () => {
    const closes = [close('2026-12-07', 100_000n), close('2026-12-08', 100_000n), close('2026-12-09', 50_000n)]
    const corr: IbCorrection[] = [{ id: 1, kind: 'split', effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1 }]
    const fills = [buy(100, 100_000n, '2026-12-07')]
    const m = run(fills, '2026-12-10', { closes, corrections: corr })
    expect(m.books).toMatchObject({ shares: 200, avg: 50_000n })
    expect(m.lastClose).toBe(50_000n)
    expect(m.prevCloses).toEqual([50_000n, 50_000n, 50_000n])
    const early = run(fills, '2026-12-08', { closes, corrections: corr })
    expect(early.books).toMatchObject({ shares: 100, avg: 100_000n })
    expect(early.lastClose).toBe(100_000n)
    const plain = run([buy(200, 50_000n, '2026-12-07')], '2026-12-10', { closes: [close('2026-12-07', 50_000n), close('2026-12-08', 50_000n), close('2026-12-09', 50_000n)] })
    expect(m).toEqual(plain)
  })
  test('over a split, modes and closes equal the same cycle on never-adjusted closes', () => {
    const o = { closes: adjustedCloses, corrections: splitCorr, priceSplits: [priceSplit()] }
    const early = run(byCash(), '2026-12-08', o)
    expect(early).toMatchObject({ kind: 'reverse', reverseDay: 1, lastClose: 100_000n, prevCloses: [100_000n] })
    expect(early.books).toMatchObject({ shares: 190, avg: 100_000n })
    const m = run(byCash(), '2026-12-10', o)
    expect(m).toMatchObject({ kind: 'second-half', returned: true, lastClose: 53_000n, prevCloses: [50_000n, 52_000n, 53_000n] })
    expect(m.books).toMatchObject({ shares: 380, avg: 50_000n })
    const alreadySplit = [buy(380, 50_000n, '2026-12-07', 500)]
    expect(m).toEqual(run(alreadySplit, '2026-12-10', { closes: adjustedCloses, priceSplits: [] }))
    expect(run(byCash(), '2026-12-09', o)).toEqual(run(alreadySplit, '2026-12-09', { closes: adjustedCloses, priceSplits: [] }))
  })
  test('a denied split leaves the books alone and reads the earlier closes unadjusted', () => {
    const corrections: IbCorrection[] = [{ id: 1, kind: 'none', effectiveOn: '2026-12-09' }]
    const m = run(byCash(), '2026-12-10', { closes: adjustedCloses, corrections, priceSplits: [priceSplit({ denied: true })] })
    expect(m.books).toMatchObject({ shares: 190, avg: 100_000n })
    expect(m.lastClose).toBe(53_000n)
    expect(m.prevCloses).toEqual([100_000n, 104_000n, 53_000n])
    expect(m).toEqual(run(byCash(), '2026-12-10', { closes: tradedCloses, priceSplits: [] }))
  })
  test('an owner\'s split gives the same mornings on as-traded closes as a provider\'s split on adjusted closes', () => {
    const owner = { closes: tradedCloses, corrections: splitCorr, priceSplits: [priceSplit({ adjusted: false })] }
    const provider = { closes: adjustedCloses, corrections: splitCorr, priceSplits: [priceSplit()] }
    for (const target of ['2026-12-08', '2026-12-09', '2026-12-10']) {
      expect(run(byCash(), target, owner)).toEqual(run(byCash(), target, provider))
    }
    expect(run(byCash(), '2026-12-10', owner).prevCloses).toEqual([50_000n, 52_000n, 53_000n])
  })
  test('a split correction with an empty priceSplits list converts no close', () => {
    const m = run(byCash(), '2026-12-10', { closes: tradedCloses, corrections: splitCorr, priceSplits: [] })
    expect(m.books).toMatchObject({ shares: 380, avg: 50_000n })
    expect(m.lastClose).toBe(53_000n)
    expect(m.prevCloses).toEqual([100_000n, 104_000n, 53_000n])
  })
  test('selling everything ends the cycle on the first morning it is found', () => {
    const m = run([buy(9, 110_000n, '2026-12-07'), sell(9, 120_000n, '2026-12-08')], '2026-12-10')
    expect(m).toMatchObject({ kind: 'cycle-ended', date: '2026-12-09' })
    expect(m.books).toMatchObject({ cashCents: 200_900, realizedCents: 900 })
  })
  test('a same-day sell-out and buy keeps the cycle', () => {
    const m = run([buy(9, 110_000n, '2026-12-07'), sell(9, 120_000n, '2026-12-08'), buy(3, 115_000n, '2026-12-08')], '2026-12-09')
    expect(m).toMatchObject({ kind: 'first-half' })
    expect(m.books).toMatchObject({ shares: 3, avg: 115_000n })
  })
  test('the first morning of a weekend start is the Monday; earlier targets throw', () => {
    const c = { ...cycle, startDate: '2026-12-05' }
    expect(run([], '2026-12-07', { cycle: c })).toMatchObject({ kind: 'first-buy', date: '2026-12-07' })
    expect(() => run([], '2026-12-04', { cycle: c })).toThrow(RangeError)
    expect(() => run([], '2026-12-06', { cycle: c })).toThrow(RangeError)
    expect(() => run([], '2026-12-06')).toThrow(RangeError)
  })
  test('prevCloses holds at most five closes, oldest first', () => {
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']
    const closes = days.map((d, k) => close(d, BigInt(100_000 + k * 1_000)))
    const m = run([], '2026-12-16', { closes })
    expect(m.prevCloses).toEqual([102_000n, 103_000n, 104_000n, 105_000n, 106_000n])
    expect(m.lastClose).toBe(106_000n)
    expect(run([], '2026-12-09', { closes }).prevCloses).toEqual([100_000n, 101_000n])
  })
})
