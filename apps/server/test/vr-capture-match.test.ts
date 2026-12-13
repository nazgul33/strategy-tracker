import { describe, test, expect } from 'bun:test'
import { formatUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { matchVrFills, type VrExisting } from '../src/domain/vr/capture-match'

const D = '2026-11-09'
const TODAY = '2026-11-10'
// A booked entry here is a fill a screenshot made; a typed fill (source manual) is pinned in vr-capture-match-typed.test.ts
const ex = (kind: VrExisting['kind'], shares: number, price: string, op: string | null = null, over: Partial<VrExisting> = {}): VrExisting =>
  ({ kind, side: 'buy', shares, price: parseUsd(price), filledOn: D, orderPrice: op === null ? null : parseUsd(op), ...(kind === 'booked' ? { source: 'capture' as const } : {}), ...over })
const inc = (shares: number, price: string, op?: string, over: Partial<RawFill> = {}): RawFill =>
  ({ side: 'buy', ticker: 'TQQQ', shares, price, date: D, ...(op === undefined ? {} : { orderPrice: op }), ...over })
// [shares, price, order price, cited price] per kept row, in screenshot order
const run = (existing: VrExisting[], incoming: RawFill[]) => {
  const m = matchVrFills(existing, incoming, TODAY)
  return { dropped: m.dropped, rows: m.rows.map((r) => [r.fill.shares, r.fill.price, r.fill.orderPrice ?? null, r.dupPrice === null ? null : formatUsd(r.dupPrice)]) }
}

describe('the spec table, one entry against one fill', () => {
  type Cell = 'drop' | 'mark' | 'plain'
  const ops: Record<string, [string | null, string | undefined]> = {
    equal: ['44.39', '44.39'], entryUnknown: [null, '44.39'], fillUnknown: ['44.39', undefined], bothUnknown: [null, undefined], different: ['44.39', '44.60'],
  }
  const shapes: Record<string, [number, string]> = { samePS: [3, '44.39'], sharesOtherPrice: [3, '44.30'], otherShares: [8, '44.39'] }
  // [booked or waiting, rejected]
  const table: Record<string, Record<string, [Cell, Cell]>> = {
    samePS: { equal: ['drop', 'drop'], entryUnknown: ['drop', 'drop'], fillUnknown: ['drop', 'drop'], bothUnknown: ['drop', 'drop'], different: ['mark', 'mark'] },
    sharesOtherPrice: { equal: ['mark', 'mark'], entryUnknown: ['mark', 'plain'], fillUnknown: ['mark', 'plain'], bothUnknown: ['mark', 'plain'], different: ['plain', 'plain'] },
    otherShares: { equal: ['mark', 'mark'], entryUnknown: ['mark', 'plain'], fillUnknown: ['mark', 'plain'], bothUnknown: ['mark', 'plain'], different: ['plain', 'plain'] },
  }
  const cases = (['booked', 'waiting', 'rejected'] as const).flatMap((kind) =>
    Object.keys(shapes).flatMap((shape) => Object.keys(ops).map((op) => [kind, shape, op, table[shape]![op]![kind === 'rejected' ? 1 : 0]] as const)))

  test.each(cases)('%s entry, %s, order prices %s -> %s', (kind, shape, op, cell) => {
    const [entryOp, fillOp] = ops[op]!
    const [shares, price] = shapes[shape]!
    const got = run([ex(kind, 3, '44.39', entryOp)], [inc(shares, price, fillOp)])
    if (cell === 'drop') expect(got).toEqual({ dropped: 1, rows: [] })
    else expect(got).toEqual({ dropped: 0, rows: [[shares, price, fillOp ?? null, cell === 'mark' ? '44.39' : null]] })
  })
})

describe('the same lot under different known order prices', () => {
  test('is marked against the entry, which VR (unlike IB) does not take for another rung of the ladder', () => {
    const fill = inc(3, '44.39', '43.66')
    const got = matchVrFills([ex('booked', 3, '44.39', '44.39')], [fill], TODAY)
    expect([got.dropped, got.rows.map((r) => [r.fill, r.dupPrice])]).toEqual([0, [[fill, parseUsd('44.39')]]])
  })

  test('other ladder rows at the same close than the booked ones are marked with the booked price', () => {
    const three = [ex('booked', 1, '31.02', '31.40'), ex('booked', 1, '31.02', '31.20'), ex('booked', 1, '31.02', '31.00')]
    const two = [inc(1, '31.02', '30.80'), inc(1, '31.02', '30.60')]
    const got = matchVrFills(three, two, TODAY)
    expect(got.dropped).toBe(0)
    expect(got.rows.map((r) => [r.fill.orderPrice, r.dupPrice === null ? null : formatUsd(r.dupPrice)])).toEqual([['30.80', '31.02'], ['30.60', '31.02']])
  })
})

describe('the reviewer sequences', () => {
  const waiting = [ex('waiting', 3, '44.39', '44.39'), ex('waiting', 3, '43.66', '43.66'), ex('waiting', 3, '42.95', '42.95')]

  test('(a) a second screenshot of a ladder day: one dropped, two plain', () => {
    expect(run(waiting, [inc(3, '42.95', '42.95'), inc(3, '42.26', '42.26'), inc(3, '41.59', '41.59')]))
      .toEqual({ dropped: 1, rows: [[3, '42.26', '42.26', null], [3, '41.59', '41.59', null]] })
  })

  test('(a) the same fills without order prices: one dropped, two marked, both citing the first unused entry', () => {
    const expected = { dropped: 1, rows: [[3, '42.26', null, '44.39'], [3, '41.59', null, '44.39']] }
    expect(run(waiting, [inc(3, '42.95'), inc(3, '42.26'), inc(3, '41.59')])).toEqual(expected)
    expect(run(waiting.map((w) => ({ ...w, orderPrice: null })), [inc(3, '42.95'), inc(3, '42.26'), inc(3, '41.59')])).toEqual(expected)
  })

  test('(b) a gap open: another order price is kept and marked, the same order price is dropped', () => {
    const gap = [ex('waiting', 3, '42.00', '44.39'), ex('waiting', 3, '42.00', '43.66')]
    expect(run(gap, [inc(3, '42.00', '42.95')])).toEqual({ dropped: 0, rows: [[3, '42.00', '42.95', '42.00']] })
    expect(run(gap, [inc(3, '42.00', '43.66')])).toEqual({ dropped: 1, rows: [] })
  })

  test('(c) the same order read with other shares is marked, with an order price known or not (mark C-prime)', () => {
    const booked = [ex('booked', 3, '44.39', '44.39')]
    expect(run(booked, [inc(8, '44.39', '44.39')])).toEqual({ dropped: 0, rows: [[8, '44.39', '44.39', '44.39']] })
    expect(run(booked, [inc(8, '44.39')])).toEqual({ dropped: 0, rows: [[8, '44.39', null, '44.39']] })
  })

  test('(d) a rejected entry drops an equal fill, with or without an order price', () => {
    const rejected = [ex('rejected', 3, '44.39', '44.39')]
    expect(run(rejected, [inc(3, '44.39', '44.39')])).toEqual({ dropped: 1, rows: [] })
    expect(run(rejected, [inc(3, '44.39')])).toEqual({ dropped: 1, rows: [] })
  })

  test('(d) with both order prices known, a rejected entry marks a fill that differs in order price, price or shares', () => {
    const rejected = [ex('rejected', 3, '44.39', '44.39')]
    expect(run(rejected, [inc(3, '44.39', '44.30')]).rows).toEqual([[3, '44.39', '44.30', '44.39']])
    expect(run(rejected, [inc(3, '44.40', '44.39')]).rows).toEqual([[3, '44.40', '44.39', '44.39']])
    expect(run(rejected, [inc(8, '44.39', '44.39')]).rows).toEqual([[8, '44.39', '44.39', '44.39']])
  })

  test('(d) with an unknown order price a rejected entry never marks', () => {
    expect(run([ex('rejected', 3, '44.39')], [inc(3, '44.30', '44.39')]).rows).toEqual([[3, '44.30', '44.39', null]])
    expect(run([ex('rejected', 3, '44.39')], [inc(8, '44.39', '44.39')]).rows).toEqual([[8, '44.39', '44.39', null]])
    expect(run([ex('rejected', 3, '44.39', '44.39')], [inc(3, '44.40')]).rows).toEqual([[3, '44.40', null, null]])
  })

  test('(e) two equal entries cancel two equal fills and a third is kept: plain without order prices', () => {
    expect(run([ex('booked', 3, '44.39'), ex('booked', 3, '44.39')], [inc(3, '44.39'), inc(3, '44.39'), inc(3, '44.39')]))
      .toEqual({ dropped: 2, rows: [[3, '44.39', null, null]] })
  })

  test('(e) the same with one known order price: the third is marked, never booked unseen', () => {
    expect(run([ex('booked', 3, '44.39', '44.39'), ex('booked', 3, '44.39', '44.39')], [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39')]))
      .toEqual({ dropped: 2, rows: [[3, '44.39', '44.39', '44.39']] })
  })

  test('(e2) two leftover fills that both match one entry are both marked', () => {
    const booked = [ex('booked', 3, '42.00', '44.39')]
    expect(run(booked, [inc(3, '42.00', '46.00'), inc(3, '42.00', '45.15')]).rows).toEqual([[3, '42.00', '46.00', '42.00'], [3, '42.00', '45.15', '42.00']])
    expect(run(booked, [inc(3, '42.80', '44.39'), inc(3, '42.00', '45.15')]).rows).toEqual([[3, '42.80', '44.39', '42.00'], [3, '42.00', '45.15', '42.00']])
  })

  test('a row repeated by vision is dropped once and its twin is marked', () => {
    expect(run([ex('booked', 3, '44.39', '44.39')], [inc(3, '44.39', '44.39'), inc(3, '44.30', '44.39')]))
      .toEqual({ dropped: 1, rows: [[3, '44.30', '44.39', '44.39']] })
  })

  test('(g) an order price that is empty or unreadable counts as unknown', () => {
    for (const unknown of ['', 'n/a']) expect(run([ex('booked', 3, '44.39', '44.39')], [inc(3, '44.39', unknown)])).toEqual({ dropped: 1, rows: [] })
    expect(run([ex('booked', 3, '44.39', null, { orderPrice: 0n })], [inc(3, '44.39', '43.66')])).toEqual({ dropped: 1, rows: [] })
  })

  test('(g) an order price of zero is a market order, in any spelling: marked against a limit fill, dropped against one without an order price', () => {
    for (const zero of ['0', '0.0000', '0.00']) {
      expect(run([ex('booked', 3, '44.39', '44.39')], [inc(3, '44.39', zero)])).toEqual({ dropped: 0, rows: [[3, '44.39', zero, '44.39']] })
      expect(run([ex('booked', 3, '44.39')], [inc(3, '44.39', zero)])).toEqual({ dropped: 1, rows: [] })
    }
  })

  test('(g) an order price in four decimals equals the stored one', () => {
    expect(run([ex('booked', 3, '44.39', '44.39')], [inc(8, '44.39', '44.3900')]).rows).toEqual([[8, '44.39', '44.3900', '44.39']])
  })

  test('(h) a fill with no date uses today: it drops against today, and against yesterday it is only marked', () => {
    expect(run([ex('booked', 3, '44.39', '44.39', { filledOn: TODAY })], [inc(3, '44.39', '44.39', { date: undefined })])).toEqual({ dropped: 1, rows: [] })
    expect(run([ex('booked', 3, '44.39', '44.39', { filledOn: D })], [inc(3, '44.39', '44.39', { date: undefined })]))
      .toEqual({ dropped: 0, rows: [[3, '44.39', '44.39', '44.39']] })
  })
})

describe('what a fill that cannot be told apart from an entry may and may not lose', () => {
  test('a fill without an order price against two equal entries of different orders is marked, not dropped', () => {
    const gap = [ex('waiting', 3, '42.00', '44.39'), ex('waiting', 3, '42.00', '43.66')]
    expect(run(gap, [inc(3, '42.00')])).toEqual({ dropped: 0, rows: [[3, '42.00', null, '42.00']] })
    expect(run(gap.map((g) => ({ ...g, kind: 'rejected' as const })), [inc(3, '42.00')])).toEqual({ dropped: 0, rows: [[3, '42.00', null, '42.00']] })
  })

  test('as many fills without an order price as entries of different orders: all dropped; one more fill is kept plain', () => {
    const gap = [ex('waiting', 3, '42.00', '44.39'), ex('waiting', 3, '42.00', '43.66')]
    expect(run(gap, [inc(3, '42.00'), inc(3, '42.00')])).toEqual({ dropped: 2, rows: [] })
    expect(run(gap, [inc(3, '42.00'), inc(3, '42.00'), inc(3, '42.00')])).toEqual({ dropped: 2, rows: [[3, '42.00', null, null]] })
  })

  test('the entries that fills with an order price take first do not count against a fill without one', () => {
    const gap = [ex('waiting', 3, '42.00', '44.39'), ex('waiting', 3, '42.00', '43.66')]
    expect(run(gap, [inc(3, '42.00', '44.39'), inc(3, '42.00')])).toEqual({ dropped: 2, rows: [] })
    expect(run([...gap, ex('waiting', 3, '42.00', '42.95')], [inc(3, '42.00', '44.39'), inc(3, '42.00')])).toEqual({ dropped: 1, rows: [[3, '42.00', null, '42.00']] })
  })

  test('an entry without an order price still takes a fill without one, whatever other entries of the lot exist', () => {
    expect(run([ex('waiting', 3, '42.00'), ex('waiting', 3, '42.00', '44.39'), ex('waiting', 3, '42.00', '43.66')], [inc(3, '42.00')])).toEqual({ dropped: 1, rows: [] })
  })

  test('a market fill against a limit fill of the same lot, price and day is marked, not dropped', () => {
    expect(run([ex('booked', 3, '44.39', '44.39')], [inc(3, '44.39', '0')])).toEqual({ dropped: 0, rows: [[3, '44.39', '0', '44.39']] })
    expect(run([ex('booked', 3, '44.39')], [inc(3, '44.39', '0')])).toEqual({ dropped: 1, rows: [] })
    expect(run([ex('booked', 3, '44.39', '44.39'), ex('booked', 3, '44.39')], [inc(3, '44.39', '0')])).toEqual({ dropped: 1, rows: [] })
  })

  test('a row read twice whose first copy is dropped against a booked fill without an order price: the second is marked', () => {
    expect(run([ex('booked', 3, '44.39')], [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39')])).toEqual({ dropped: 1, rows: [[3, '44.39', '44.39', '44.39']] })
  })

  test('a buy read above its own order price is marked; a sell below it is marked; op 0 is exempt', () => {
    expect(run([], [inc(3, '44.50', '44.39')])).toEqual({ dropped: 0, rows: [[3, '44.50', '44.39', '44.50']] })
    expect(run([], [inc(3, '44.00', '44.39', { side: 'sell' })])).toEqual({ dropped: 0, rows: [[3, '44.00', '44.39', '44.00']] })
    expect(run([], [inc(3, '44.39', '44.39'), inc(3, '44.50', '44.39', { side: 'sell' })])).toEqual({
      dropped: 0, rows: [[3, '44.39', '44.39', null], [3, '44.50', '44.39', null]],
    })
    expect(run([], [inc(3, '44.50', '0')])).toEqual({ dropped: 0, rows: [[3, '44.50', '0', null]] })
  })
})

describe('a market fill and a fill without an order price share one entry without an order price', () => {
  test('both orders of the rows give two dropped', () => {
    const entries = [ex('booked', 3, '44.39'), ex('booked', 3, '44.39', '44.39')]
    expect(run(entries, [inc(3, '44.39'), inc(3, '44.39', '0')])).toEqual({ dropped: 2, rows: [] })
    expect(run(entries, [inc(3, '44.39', '0'), inc(3, '44.39')])).toEqual({ dropped: 2, rows: [] })
  })
})
