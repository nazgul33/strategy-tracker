import { describe, test, expect } from 'bun:test'
import { ibReplay } from '@st/strategies/infinite-buying'
import type { IbClose, IbCorrection, IbCycleParams, IbFill, IbReverseSchedule } from '@st/strategies/infinite-buying'

const cycle = (reverse?: IbReverseSchedule): IbCycleParams => ({
  startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0, ...(reverse ? { reverse } : {}),
})
let seq = 0
const buy = (shares: number, price: bigint, filledOn: string): IbFill => ({ id: ++seq, side: 'buy', shares, price, feeCents: 0, filledOn })
const close = (date: string, c: bigint): IbClose => ({ date, close: c })
const run = (fills: IbFill[], target: string, reverse?: IbReverseSchedule, closes: IbClose[] = []) =>
  ibReplay({ cycle: cycle(reverse), fills, corrections: [], holds: [], closes, priceSplits: [], target })

const t175 = () => [buy(175, 100_000n, '2026-12-07')]
const byT = () => [buy(191, 100_000n, '2026-12-07')]
const exitCloses = [close('2026-12-07', 80_000n), close('2026-12-08', 84_000n), close('2026-12-09', 86_000n)]

describe('ib replay with a reverse threshold', () => {
  test('no schedule: the replay is the default', () => {
    const open = { openTenths: null, openOnPrice: false, changes: [] }
    for (const day of ['2026-12-08', '2026-12-09', '2026-12-10']) {
      expect(run(byT(), day, undefined, exitCloses)).toEqual(run(byT(), day, open, exitCloses))
      expect(run(t175(), day, undefined, exitCloses)).toEqual(run(t175(), day, open, exitCloses))
    }
  })
  test('T 17.500 against 17.5 stays normal (not above); against 17.4 enters reverse by T on 12-08', () => {
    expect(run(t175(), '2026-12-08', { openTenths: 175, openOnPrice: false, changes: [] }).kind).toBe('second-half')
    expect(run(t175(), '2026-12-08', { openTenths: 174, openOnPrice: false, changes: [] })).toMatchObject({
      kind: 'reverse', reverseReason: 't', reverseDay: 1, reverseAboveTenths: 174,
    })
  })
  test('a change from 12-09: 12-08 keeps second-half, 12-09 enters reverse', () => {
    const reverse = { openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: 170, onPrice: false }] }
    const m8 = run(t175(), '2026-12-08', reverse)
    expect(m8.kind).toBe('second-half')
    expect(m8.reverseAboveTenths).toBe(190)
    expect(run(t175(), '2026-12-09', reverse)).toMatchObject({
      kind: 'reverse', reverseReason: 't', reverseDay: 1, reverseEnteredOn: '2026-12-09', reverseAboveTenths: 170,
    })
  })
  test("the exit test uses the morning's value: byT() and exitCloses, a change to 19.5 from 12-10 exits on 12-10", () => {
    expect(run(byT(), '2026-12-10', undefined, exitCloses)).toMatchObject({ kind: 'reverse', reverseDay: 3 })
    const reverse = { openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-10', tenths: 195, onPrice: false }] }
    expect(run(byT(), '2026-12-09', reverse, exitCloses)).toMatchObject({ kind: 'reverse', reverseDay: 2 })
    expect(run(byT(), '2026-12-10', reverse, exitCloses)).toMatchObject({ kind: 'second-half', reverseDay: 0 })
  })
  test('reverseAboveTenths is the value of the morning (190 with no schedule)', () => {
    expect(run(t175(), '2026-12-08').reverseAboveTenths).toBe(190)
    expect(run([], '2026-12-07').reverseAboveTenths).toBe(190)
    expect(run(t175(), '2026-12-08', { openTenths: 160, openOnPrice: false, changes: [] }).reverseAboveTenths).toBe(160)
  })
  test('a first-buy morning (nothing held, no sell) resets reverse mode: a later entry counts from day 1 again', () => {
    const wipe: IbCorrection = { id: 1, kind: 'split', effectiveOn: '2026-12-09', ratioNum: 1, ratioDen: 1000 }
    const inReverse = (target: string, corrections: IbCorrection[], fills: IbFill[] = byT()) =>
      ibReplay({ cycle: cycle(), fills, corrections, holds: [], closes: [], priceSplits: [], target })
    expect(inReverse('2026-12-08', [])).toMatchObject({ kind: 'reverse', mode: 'reverse', reverseDay: 1, reverseReason: 't' })
    expect(inReverse('2026-12-09', [wipe])).toMatchObject({
      kind: 'first-buy', mode: 'normal', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
    })
    const rebought = [...byT(), buy(5, 100_000n, '2026-12-09')]
    expect(inReverse('2026-12-10', [wipe], rebought)).toMatchObject({
      kind: 'reverse', mode: 'reverse', reverseDay: 1, reverseEnteredOn: '2026-12-10', reverseReason: 't',
    })
  })
})
