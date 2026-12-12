import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { matchVrCapture } from '../src/domain/vr/capture-identity'
import { matchVrFills, matchVrFillsUsing, type VrExisting } from '../src/domain/vr/capture-match'

const D = '2026-11-09'
const TODAY = '2026-11-10'
const ID = { orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }
const ex = (kind: VrExisting['kind'], id: number, shares: number, price: string, op: string | null, over: Partial<VrExisting> = {}): VrExisting =>
  ({ kind, id, side: 'buy', shares, price: parseUsd(price), filledOn: D, orderPrice: op === null ? null : parseUsd(op), ...over })
const idEx = (kind: VrExisting['kind'], id: number, shares: number, price: string, op = '44.39', over: Partial<VrExisting> = {}) => ex(kind, id, shares, price, op, { ...ID, ...over })
const inc = (shares: number, price: string, op?: string, over: Partial<RawFill> = {}): RawFill =>
  ({ side: 'buy', ticker: 'TQQQ', shares, price, date: D, ...(op === undefined ? {} : { orderPrice: op }), ...over })
const idInc = (shares: number, price: string, over: Partial<RawFill> = {}) => inc(shares, price, '44.39', { ...ID, ...over })

describe('matchVrCapture: the identity pass', () => {
  test('an identified fill equal in identity, shares and price is dropped, naming the entry', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39')], TODAY)
    expect(m.rows).toEqual([])
    expect(m.drops.map((d) => d.entry.id)).toEqual([11])
  })

  test('a waiting or a rejected entry is dropped against by identity, and the booked entry comes first', () => {
    expect(matchVrCapture([idEx('waiting', 5, 3, '44.39')], [idInc(3, '44.39')], TODAY).drops.map((d) => [d.entry.kind, d.entry.id])).toEqual([['waiting', 5]])
    expect(matchVrCapture([idEx('rejected', 6, 3, '44.39')], [idInc(3, '44.39')], TODAY).drops.map((d) => [d.entry.kind, d.entry.id])).toEqual([['rejected', 6]])
    expect(matchVrCapture([idEx('waiting', 5, 3, '44.39'), idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39')], TODAY).drops.map((d) => d.entry.id)).toEqual([11])
  })

  test('the same identity with more executed shares is kept, marked with the entry price and says which entry it updates', () => {
    const m = matchVrCapture([idEx('booked', 11, 2, '44.30')], [idInc(3, '44.39')], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows).toHaveLength(1)
    expect(m.rows[0]!.dupPrice).toBe(parseUsd('44.30'))
    expect(m.rows[0]!.updates?.id).toBe(11)
  })

  test('the same identity with the same shares and another price updates the entry too', () => {
    const m = matchVrCapture([idEx('waiting', 5, 3, '44.30')], [idInc(3, '44.39')], TODAY)
    expect(m.rows.map((r) => [r.dupPrice, r.updates?.id])).toEqual([[parseUsd('44.30'), 5]])
  })

  test('another order time is another order: kept and marked against the entry, never dropped', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39', { orderTime: '09:40:00' })], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[parseUsd('44.39'), null]])
  })

  test('an identified fill against a typed fill uses the heuristic rules, and the drop names the typed fill', () => {
    const typed = ex('booked', 11, 3, '44.39', null)
    const m = matchVrCapture([typed], [idInc(3, '44.39')], TODAY)
    expect(m.rows).toEqual([])
    expect(m.drops.map((d) => d.entry)).toEqual([typed])
    const other = matchVrCapture([typed], [idInc(3, '44.30')], TODAY)
    expect(other.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[parseUsd('44.39'), null]])
  })

  test('a fill that lacks a part of the identity (no time, no date, a market order price) is not identified', () => {
    const entry = idEx('booked', 11, 3, '44.39')
    for (const f of [idInc(3, '44.30', { orderTime: undefined }), idInc(3, '44.30', { date: undefined }), idInc(3, '44.30', { orderPrice: '0.0000' })]) {
      expect(matchVrCapture([entry], [f], TODAY).rows.every((r) => r.updates === null)).toBe(true)
    }
  })

  test('twins in one screenshot skip the identity pass and keep the twin rule', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39'), idInc(3, '44.39')], TODAY)
    expect(m.rows).toHaveLength(1)
    expect(m.rows[0]!.updates).toBeNull()
    expect(m.rows[0]!.dupPrice).toBe(parseUsd('44.39'))
    expect(m.drops).toHaveLength(1)
  })

  test('entries an identity accounted for are not used again by the heuristic passes', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39'), inc(3, '44.39', '44.39', { orderTime: '10:00:00' })], TODAY)
    expect(m.drops.map((d) => d.entry.id)).toEqual([11])
    expect(m.rows).toHaveLength(1)
  })

  test('swapping an identified fill and a fill of equal values with no time gives the same result', () => {
    const entries = [ex('booked', 12, 3, '44.39', '44.39'), idEx('booked', 11, 3, '44.39')]
    const x = idInc(3, '44.39', { orderTime: '09:40:00' }), y = idInc(3, '44.39', { orderTime: undefined })
    const used = (fills: RawFill[]) => { const m = matchVrCapture(entries, fills, TODAY); return { rows: m.rows.length, drops: m.drops.map((d) => [d.fill === x ? 'x' : 'y', d.entry.id]).sort() } }
    expect(used([x, y])).toEqual({ rows: 0, drops: [['x', 12], ['y', 11]] })
    expect(used([y, x])).toEqual(used([x, y]))
    const lone = (fills: RawFill[]) => matchVrCapture([entries[1]!], fills, TODAY).rows.map((r) => r.fill === x ? 'x' : 'y')
    expect(lone([x, y])).toEqual(['x'])
    expect(lone([y, x])).toEqual(['x'])
  })

  test('the rows come back in screenshot order', () => {
    const m = matchVrCapture([idEx('booked', 11, 2, '44.30', '44.39')], [inc(1, '40.00', '40.00'), idInc(3, '44.39'), inc(1, '41.00', '41.00')], TODAY)
    expect(m.rows.map((r) => r.fill.price)).toEqual(['40.00', '44.39', '41.00'])
  })
})

describe('matchVrFillsUsing: the heuristic result names the entry of a drop', () => {
  test('a noDrop predicate keeps the fill (marked by rule A) and leaves the entry unused', () => {
    const entries = [ex('booked', 11, 3, '44.39', '44.39')]
    const got = matchVrFillsUsing(entries, [inc(3, '44.39', '44.39')], TODAY, () => true)
    expect(got.drops).toEqual([])
    expect(got.rows.map((r) => r.dupPrice)).toEqual([parseUsd('44.39')])
  })

  test('a drop carries the entry it used up, and matchVrFills stays as it was', () => {
    const entries = [ex('waiting', 5, 3, '44.39', '44.39'), ex('booked', 11, 3, '44.39', '44.39')]
    const got = matchVrFillsUsing(entries, [inc(3, '44.39', '44.39')], TODAY)
    expect(got.drops.map((d) => [d.index, d.entry.kind, d.entry.id])).toEqual([[0, 'booked', 11]])
    expect(got.rows).toEqual([])
    expect(matchVrFills(entries, [inc(3, '44.39', '44.39')], TODAY)).toEqual({ rows: [], dropped: 1 })
  })
})
