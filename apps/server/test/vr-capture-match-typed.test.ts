import { describe, test, expect } from 'bun:test'
import { formatUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { matchVrFills, matchVrFillsUsing, type VrExisting } from '../src/domain/vr/capture-match'

const D = '2026-11-09'
const TODAY = '2026-11-10'
const ex = (kind: VrExisting['kind'], shares: number, price: string, op: string | null = null, over: Partial<VrExisting> = {}): VrExisting =>
  ({ kind, side: 'buy', shares, price: parseUsd(price), filledOn: D, orderPrice: op === null ? null : parseUsd(op), ...over })
const inc = (shares: number, price: string, op?: string, over: Partial<RawFill> = {}): RawFill =>
  ({ side: 'buy', ticker: 'TQQQ', shares, price, date: D, ...(op === undefined ? {} : { orderPrice: op }), ...over })
// [shares, price, order price, cited price] per kept row, in screenshot order
const run = (existing: VrExisting[], incoming: RawFill[]) => {
  const m = matchVrFills(existing, incoming, TODAY)
  return { dropped: m.dropped, rows: m.rows.map((r) => [r.fill.shares, r.fill.price, r.fill.orderPrice ?? null, r.dupPrice === null ? null : formatUsd(r.dupPrice)]) }
}

describe('a typed fill has no order price', () => {
  const typed = [ex('booked', 3, '44.39', null, { source: 'manual' })]
  test('the same fill read with an order price is kept and marked, citing the typed fill (it may be another rung)', () => {
    expect(run(typed, [inc(3, '44.39', '44.39')])).toEqual({ dropped: 0, rows: [[3, '44.39', '44.39', '44.39']] })
  })
  test('the same fill read without an order price is still dropped', () => {
    expect(run(typed, [inc(3, '44.39')])).toEqual({ dropped: 1, rows: [] })
  })
  test('a market fill is marked against it, not dropped', () => {
    expect(run(typed, [inc(3, '44.39', '0')])).toEqual({ dropped: 0, rows: [[3, '44.39', '0', '44.39']] })
  })
  test('a booked fill that a screenshot made (no order price stored: a market fill) drops both', () => {
    const shot = [ex('booked', 3, '44.39', null, { source: 'capture' })]
    expect(run(shot, [inc(3, '44.39', '44.39')])).toEqual({ dropped: 1, rows: [] })
    expect(run(shot, [inc(3, '44.39', '0')])).toEqual({ dropped: 1, rows: [] })
  })
  test('a waiting or rejected row without an order price drops as before', () => {
    expect(run([ex('waiting', 3, '44.39')], [inc(3, '44.39', '44.39')])).toEqual({ dropped: 1, rows: [] })
    expect(run([ex('rejected', 3, '44.39')], [inc(3, '44.39', '0')])).toEqual({ dropped: 1, rows: [] })
  })
  test('another rung of the same lot is marked, citing the typed fill', () => {
    expect(run(typed, [inc(3, '43.66', '43.66')])).toEqual({ dropped: 0, rows: [[3, '43.66', '43.66', '44.39']] })
  })
  test('with its own row in the same screenshot both are kept marked, citing the typed fill', () => {
    expect(run(typed, [inc(3, '44.39', '44.39'), inc(3, '43.66', '43.66')]))
      .toEqual({ dropped: 0, rows: [[3, '44.39', '44.39', '44.39'], [3, '43.66', '43.66', '44.39']] })
  })
})

describe('mark C-prime: the same price, other shares, an order price unknown', () => {
  test('a typed fill and a read of other shares at its price: marked, citing the entry', () => {
    expect(run([ex('booked', 3, '44.39', null, { source: 'manual' })], [inc(5, '44.39')])).toEqual({ dropped: 0, rows: [[5, '44.39', null, '44.39']] })
  })
  test('either order price unknown, a booked or a waiting entry', () => {
    expect(run([ex('waiting', 3, '44.39', '44.39')], [inc(5, '44.39')]).rows).toEqual([[5, '44.39', null, '44.39']])
    expect(run([ex('booked', 3, '44.39', null, { source: 'capture' })], [inc(5, '44.39', '44.39')]).rows).toEqual([[5, '44.39', '44.39', '44.39']])
    expect(run([ex('booked', 3, '44.39', '44.39')], [inc(5, '44.39', '0')]).rows).toEqual([[5, '44.39', '0', '44.39']])
  })
  test('both order prices known and different is another rung: plain', () => {
    expect(run([ex('booked', 3, '44.39', '44.39')], [inc(5, '44.39', '45.00')]).rows).toEqual([[5, '44.39', '45.00', null]])
  })
  test('a rejected entry does not mark, an entry a drop used does not mark, another price or day does not mark', () => {
    expect(run([ex('rejected', 3, '44.39')], [inc(5, '44.39')]).rows).toEqual([[5, '44.39', null, null]])
    expect(run([ex('waiting', 3, '44.39')], [inc(3, '44.39'), inc(5, '44.39')]).rows).toEqual([[5, '44.39', null, null]])
    expect(run([ex('booked', 3, '44.39')], [inc(5, '44.40')]).rows).toEqual([[5, '44.40', null, null]])
    expect(run([ex('booked', 3, '44.39')], [inc(5, '44.39', undefined, { date: '2026-11-03' })]).rows).toEqual([[5, '44.39', null, null]])
  })
})

describe('which entry a drop uses (280.14)', () => {
  test('a fill without an order price uses the entry without one before the entry with one', () => {
    const withOp = ex('booked', 3, '42.00', '44.39', { id: 1, source: 'capture' }), without = ex('booked', 3, '42.00', null, { id: 2, source: 'capture' })
    for (const entries of [[withOp, without], [without, withOp]]) {
      const got = matchVrFillsUsing(entries, [inc(3, '42.00')], TODAY)
      expect(got.rows).toEqual([])
      expect(got.drops[0]!.entry).toBe(without)
    }
  })
})
