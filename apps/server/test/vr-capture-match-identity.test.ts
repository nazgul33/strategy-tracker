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

  test('the same identity with fewer executed shares is an older view of the order: dropped against the entry, never an update', () => {
    const m = matchVrCapture([idEx('waiting', 5, 3, '44.30')], [idInc(2, '44.39')], TODAY)
    expect(m.rows).toEqual([])
    expect(m.drops.map((d) => d.entry.id)).toEqual([5])
  })

  test('with several entries of one identity, a fill with fewer shares than the largest drops against the largest', () => {
    const entries = [idEx('booked', 11, 1, '44.39'), idEx('waiting', 5, 3, '44.39')]
    expect(matchVrCapture(entries, [idInc(1, '44.39')], TODAY).drops.map((d) => d.entry.id)).toEqual([5])
    expect(matchVrCapture(entries, [idInc(3, '44.39')], TODAY).drops.map((d) => d.entry.id)).toEqual([5])
  })

  test('another order time is another order: kept and marked against the entry, never dropped', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39', { orderTime: '09:40:00' })], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[parseUsd('44.39'), null]])
  })

  test('an identified fill against a typed fill without an order price is kept and marked, citing the typed fill (ruling 1)', () => {
    const typed = ex('booked', 11, 3, '44.39', null, { source: 'manual' })
    const m = matchVrCapture([typed], [idInc(3, '44.39')], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[parseUsd('44.39'), null]])
    const other = matchVrCapture([typed], [idInc(3, '44.30')], TODAY)
    expect(other.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[parseUsd('44.39'), null]])
  })

  test('an identified fill against a fill a screenshot booked without an order price drops, and the drop names it', () => {
    const shot = ex('booked', 11, 3, '44.39', null, { source: 'capture' })
    const m = matchVrCapture([shot], [idInc(3, '44.39')], TODAY)
    expect(m.rows).toEqual([])
    expect(m.drops.map((d) => d.entry)).toEqual([shot])
  })

  test('a fill that lacks a part of the identity (no time, no date, a market order price) is not identified', () => {
    const entry = idEx('booked', 11, 3, '44.39')
    for (const f of [idInc(3, '44.30', { orderTime: undefined }), idInc(3, '44.30', { date: undefined }), idInc(3, '44.30', { orderPrice: '0.0000' })]) {
      const m = matchVrCapture([entry], [f], TODAY)
      expect(m.rows).toHaveLength(1)
      expect(m.rows.every((r) => r.updates === null)).toBe(true)
    }
  })

  test('two rows of one full identity, shares and price are one fill read twice: one is kept, the copy is dropped and names no entry (ruling 4)', () => {
    const m = matchVrCapture([], [idInc(3, '44.39'), idInc(3, '44.39')], TODAY)
    expect(m.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[null, null]])
    expect(m.drops).toEqual([])
    expect(m.copies).toHaveLength(1)
  })

  test('with an entry of that identity the kept one is dropped against it and the copy is only counted', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39'), idInc(3, '44.39'), idInc(3, '44.39')], TODAY)
    expect(m.rows).toEqual([])
    expect(m.drops.map((d) => d.entry.id)).toEqual([11])
    expect(m.copies).toHaveLength(2)
  })

  test('the same identity with other executed shares keeps the twin mark and skips the identity pass', () => {
    const m = matchVrCapture([], [idInc(3, '44.39'), idInc(4, '44.39')], TODAY)
    expect(m.copies).toEqual([])
    expect(m.rows.map((r) => [r.fill.shares, r.dupPrice, r.updates])).toEqual([[3, null, null], [4, parseUsd('44.39'), null]])
    expect(m.drops).toEqual([])
  })

  test('rows of one identity that differ in price are not copies', () => {
    const m = matchVrCapture([], [idInc(3, '44.39'), idInc(3, '44.30')], TODAY)
    expect(m.copies).toEqual([])
    expect(m.rows).toHaveLength(2)
  })

  test('copies of an unidentified fill are not dropped (no identity to tell them from two rungs)', () => {
    const m = matchVrCapture([], [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39')], TODAY)
    expect(m.copies).toEqual([])
    expect(m.rows).toHaveLength(2)
  })

  test('the copy kept is one whose fee was read, then the lower fee by value, then the first row', () => {
    const none = idInc(3, '44.39'), nine = idInc(3, '44.39', { fee: '9.00' }), ten = idInc(3, '44.39', { fee: '10.00' })
    expect(matchVrCapture([], [none, ten], TODAY).rows[0]!.fill).toBe(ten)
    expect(matchVrCapture([], [ten, none], TODAY).rows[0]!.fill).toBe(ten)
    expect(matchVrCapture([], [ten, nine, none], TODAY).rows[0]!.fill).toBe(nine)
    const a = idInc(3, '44.39'), b = idInc(3, '44.39')
    expect(matchVrCapture([], [a, b], TODAY).rows[0]!.fill).toBe(a)
  })

  test('another side is another order: a sell is not dropped against a buy entry of the same type string', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [idInc(3, '44.39', { side: 'sell' })], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows[0]!.updates).toBeNull()
    const two = matchVrCapture([], [idInc(3, '44.39'), idInc(3, '44.39', { side: 'sell' })], TODAY)
    expect(two.copies).toEqual([])
  })

  test('which copy is kept does not depend on the order of the rows', () => {
    const a = idInc(3, '44.39', { fee: '0.10' }), b = idInc(3, '44.39')
    expect(matchVrCapture([], [a, b], TODAY).rows[0]!.fill).toBe(matchVrCapture([], [b, a], TODAY).rows[0]!.fill)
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

  test('the result is the same for every order of mixed identified, twin and unidentified fills', () => {
    const entries = [idEx('booked', 11, 3, '44.39'), ex('booked', 12, 2, '43.00', '43.00'), idEx('waiting', 13, 1, '41.00', '41.00', { orderTime: '09:55:00' })]
    const a = idInc(3, '44.39')
    const t1 = idInc(2, '43.00', { orderPrice: '43.00', orderTime: '09:50:00' }), t2 = idInc(1, '43.00', { orderPrice: '43.00', orderTime: '09:50:00' })
    const u = inc(1, '41.00', '41.00')
    const c = idInc(2, '40.00', { orderPrice: '40.00', orderTime: '10:05:00' })
    const tag = new Map<RawFill, string>([[a, 'a'], [t1, 't'], [t2, 't'], [u, 'u'], [c, 'c']])
    const sig = (fills: RawFill[]) => {
      const m = matchVrCapture(entries, fills, TODAY)
      return {
        rows: m.rows.map((r) => [tag.get(r.fill), r.dupPrice, r.updates?.id ?? null]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
        drops: m.drops.map((d) => [tag.get(d.fill), d.entry.id]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
      }
    }
    const base = sig([a, t1, t2, u, c])
    expect(base.rows.length + base.drops.length).toBe(5)
    expect(base.drops).toContainEqual(['a', 11])
    const perms = (xs: RawFill[]): RawFill[][] => xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]))
    for (const p of perms([a, t1, t2, u, c])) expect(sig(p)).toEqual(base)
  })

  test('the same limit order read with another order price is the near identity: marked citing the entry price (ruling 3)', () => {
    const entry = idEx('booked', 11, 3, '44.39')
    const m = matchVrCapture([entry], [idInc(3, '43.60', { orderPrice: '43.60' })], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[parseUsd('44.39'), null]])
    expect(matchVrCapture([idEx('waiting', 5, 3, '44.39')], [idInc(3, '43.60', { orderPrice: '43.60' })], TODAY).rows[0]!.dupPrice).toBe(parseUsd('44.39'))
  })

  test('another order time, type, ordered shares, side or day is not the near identity: plain', () => {
    const entry = idEx('booked', 11, 3, '44.39')
    for (const over of [{ orderTime: '09:40:00' }, { orderType: '매수/지정가' }, { orderedShares: 5 }, { side: 'sell' as const }, { date: '2026-11-06' }]) {
      const m = matchVrCapture([entry], [idInc(3, '43.60', { orderPrice: '43.60', ...over })], TODAY)
      expect(m.rows.map((r) => r.dupPrice)).toEqual([null])
    }
  })

  test('the rows come back in screenshot order', () => {
    const m = matchVrCapture([idEx('booked', 11, 2, '44.30', '44.39')], [inc(1, '40.00', '40.00'), idInc(3, '44.39'), inc(1, '41.00', '41.00')], TODAY)
    expect(m.rows.map((r) => r.fill.price)).toEqual(['40.00', '44.39', '41.00'])
  })
})

describe('a market order has an identity (ruling 2)', () => {
  const MKT = { orderType: '매수/시장가', orderedShares: 3, orderTime: '09:31:05' }
  const mktEx = (kind: VrExisting['kind'], id: number, shares: number, price: string, over: Partial<VrExisting> = {}) =>
    ex(kind, id, shares, price, null, { ...MKT, source: 'capture', ...over })
  const mkt = (shares: number, price: string, over: Partial<RawFill> = {}) => inc(shares, price, '0.0000', { ...MKT, ...over })

  test('the same market order read again is dropped by identity, naming the entry', () => {
    const entry = mktEx('booked', 11, 3, '44.50')
    const m = matchVrCapture([entry], [mkt(3, '44.50')], TODAY)
    expect(m.rows).toEqual([])
    expect(m.drops.map((d) => d.entry)).toEqual([entry])
  })

  test('the same market order with more executed shares updates the entry', () => {
    const m = matchVrCapture([mktEx('booked', 11, 2, '44.50')], [mkt(3, '44.50')], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows.map((r) => [r.dupPrice, r.updates?.id])).toEqual([[parseUsd('44.50'), 11]])
  })

  test('an older view (fewer shares executed) is dropped against the entry', () => {
    const m = matchVrCapture([mktEx('waiting', 5, 3, '44.50')], [mkt(2, '44.55')], TODAY)
    expect(m.rows).toEqual([])
    expect(m.drops.map((d) => d.entry.id)).toEqual([5])
  })

  test('another market order at the same price (another time) is kept, not dropped', () => {
    const m = matchVrCapture([mktEx('booked', 11, 3, '44.50')], [mkt(3, '44.50', { orderTime: '09:40:00' })], TODAY)
    expect(m.drops).toEqual([])
    expect(m.rows.map((r) => [r.dupPrice, r.updates])).toEqual([[null, null]])
  })

  test('a market order is not the same order as a limit order of the same time, shares and price read as 0', () => {
    const m = matchVrCapture([idEx('booked', 11, 3, '44.39')], [mkt(3, '44.39')], TODAY)
    expect(m.rows.map((r) => r.updates)).toEqual([null])
  })

  test('two market rows of one identity, shares and price are one fill read twice', () => {
    const m = matchVrCapture([], [mkt(3, '44.50'), mkt(3, '44.50')], TODAY)
    expect(m.rows).toHaveLength(1)
    expect(m.copies).toHaveLength(1)
  })

  test('a market fill without an order time is not identified: the heuristic passes still drop it against the market entry', () => {
    const m = matchVrCapture([mktEx('booked', 11, 3, '44.50')], [mkt(3, '44.50', { orderTime: undefined })], TODAY)
    expect(m.drops.map((d) => d.entry.id)).toEqual([11])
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
    expect(matchVrFills(entries, [inc(3, '44.39', '44.39')], TODAY)).toMatchObject({ rows: [], dropped: 1 })
  })
})
