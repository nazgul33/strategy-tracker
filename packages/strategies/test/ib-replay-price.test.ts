import { describe, test, expect } from 'bun:test'
import { ibReplay, reverseOnPriceOn } from '@st/strategies/infinite-buying'
import type { IbClose, IbCorrection, IbCycleParams, IbFill, IbReverseSchedule } from '@st/strategies/infinite-buying'

const onP: IbReverseSchedule = { openTenths: null, openOnPrice: true, changes: [] }
const cycle = (reverse?: IbReverseSchedule, costPpm = 0): IbCycleParams => ({
  startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm, ...(reverse ? { reverse } : {}),
})
let seq = 0
const buy = (shares: number, price: bigint, filledOn: string): IbFill => ({ id: ++seq, side: 'buy', shares, price, feeCents: 0, filledOn })
const close = (date: string, c: bigint): IbClose => ({ date, close: c })
const run = (fills: IbFill[], target: string, c: IbCycleParams, closes: IbClose[], corrections: IbCorrection[] = []) =>
  ibReplay({ cycle: c, fills, corrections, holds: [], closes, priceSplits: [], target })

// 100 shares at 10.00: the line is 8.50 (average × 0.85).
const h100 = () => [buy(100, 100_000n, '2026-12-07')]
const D = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']
const closes = (...prices: bigint[]) => prices.map((p, k) => close(D[k]!, p))

describe('ib reverse mode by price', () => {
  test('entry by price, only with the box on', () => {
    const cs = closes(84_000n)
    expect(run(h100(), '2026-12-08', cycle(onP), cs)).toMatchObject({
      kind: 'reverse', reverseDay: 1, reverseReason: 'price', reverseEnteredOn: '2026-12-08', reverseOnPrice: true,
    })
    expect(run(h100(), '2026-12-08', cycle(), cs)).toMatchObject({ kind: 'second-half', reverseOnPrice: false })
  })
  test('a close exactly on the line does not enter', () => {
    expect(run(h100(), '2026-12-08', cycle(onP), closes(85_000n)).kind).toBe('second-half')
  })
  test('both triggers on one morning: the reason is t', () => {
    expect(run([buy(191, 100_000n, '2026-12-07')], '2026-12-08', cycle(onP), closes(84_000n))).toMatchObject({ kind: 'reverse', reverseReason: 't' })
  })
  test('stay-condition 1 alone keeps reverse mode', () => {
    expect(run(h100(), '2026-12-09', cycle(onP), closes(84_000n, 84_000n))).toMatchObject({ kind: 'reverse', reverseDay: 2 })
  })
  test('stay-condition 1 at the line leaves: a close exactly on it is not below', () => {
    const m = run(h100(), '2026-12-09', cycle(onP), closes(84_000n, 85_000n))
    expect(m).toMatchObject({ kind: 'second-half', reverseDay: 0, reverseReason: null })
  })
  test('stay-condition 2 alone keeps reverse mode; a cash correction ends it', () => {
    const c = cycle({ openTenths: 199, openOnPrice: true, changes: [] })
    const fills = [buy(199, 100_000n, '2026-12-07')]
    const cs = closes(84_000n, 100_500n)
    expect(run(fills, '2026-12-09', c, cs)).toMatchObject({ kind: 'reverse', reverseDay: 2 })
    const cash: IbCorrection[] = [{ id: 1, kind: 'cash', effectiveOn: '2026-12-09', amountCents: 1_000 }]
    expect(run(fills, '2026-12-09', c, cs, cash)).toMatchObject({ kind: 'second-half', reverseDay: 0 })
  })
  test('stay-condition 2 at the edge: the cash that buys exactly one share ends reverse mode', () => {
    const c = cycle({ openTenths: 199, openOnPrice: true, changes: [] })
    const cs = closes(84_000n, 100_000n)
    expect(run([buy(199, 100_000n, '2026-12-07')], '2026-12-09', c, cs)).toMatchObject({ kind: 'second-half' })
  })
  test('stay-condition 3 alone keeps reverse mode', () => {
    const cs = [close('2026-12-07', 80_000n), close('2026-12-08', 84_000n), close('2026-12-09', 86_000n)]
    expect(run([buy(191, 100_000n, '2026-12-07')], '2026-12-10', cycle(onP), cs)).toMatchObject({ kind: 'reverse', reverseDay: 3 })
  })
  test('leaves when none holds', () => {
    expect(run(h100(), '2026-12-09', cycle(onP), closes(84_000n, 90_000n))).toMatchObject({ kind: 'second-half', reverseReason: null })
  })
  test('with no last close the run stays', () => {
    const m = run(h100(), '2026-12-09', cycle(onP), closes(84_000n))
    expect(m).toMatchObject({ kind: 'reverse', reverseDay: 2 })
    expect(m.warnings).toContain('missing-close')
  })
  test('the price trigger works every morning: after leaving, a close below the line enters again', () => {
    const cs = [close('2026-12-07', 84_000n), close('2026-12-08', 90_000n), close('2026-12-09', 90_000n), close('2026-12-10', 84_000n)]
    expect(run(h100(), '2026-12-10', cycle(onP), cs).kind).toBe('second-half')
    expect(run(h100(), '2026-12-11', cycle(onP), cs)).toMatchObject({ kind: 'reverse', reverseDay: 1, reverseReason: 'price' })
  })
  test('a change of the box from a day applies from that morning only', () => {
    const c = cycle({ openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: null, onPrice: true }] })
    const cs = closes(84_000n, 84_000n)
    expect(run(h100(), '2026-12-08', c, cs)).toMatchObject({ kind: 'second-half', reverseOnPrice: false })
    expect(run(h100(), '2026-12-09', c, cs)).toMatchObject({ kind: 'reverse', reverseReason: 'price', reverseOnPrice: true })
  })
  test('the fee rate is read by stay-condition 2: a fee change re-judges an earlier morning', () => {
    const schedule = { openTenths: 199, openOnPrice: true, changes: [] }
    const fills = [buy(199, 100_000n, '2026-12-07')]
    const cs = closes(84_000n, 100_000n)
    expect(run(fills, '2026-12-09', cycle(schedule, 0), cs).kind).toBe('second-half')
    expect(run(fills, '2026-12-09', cycle(schedule, 10_000), cs)).toMatchObject({ kind: 'reverse', reverseDay: 2 })
  })
  test('reverseOnPriceOn: no schedule false; openOnPrice before the first change; the last change on or before the morning', () => {
    expect(reverseOnPriceOn({}, '2026-12-08')).toBe(false)
    const s: IbReverseSchedule = {
      openTenths: null, openOnPrice: true, changes: [{ from: '2026-12-09', tenths: null, onPrice: false }, { from: '2026-12-11', tenths: null, onPrice: true }],
    }
    expect(reverseOnPriceOn({ reverse: s }, '2026-12-08')).toBe(true)
    expect(reverseOnPriceOn({ reverse: s }, '2026-12-09')).toBe(false)
    expect(reverseOnPriceOn({ reverse: s }, '2026-12-10')).toBe(false)
    expect(reverseOnPriceOn({ reverse: s }, '2026-12-11')).toBe(true)
  })
})
