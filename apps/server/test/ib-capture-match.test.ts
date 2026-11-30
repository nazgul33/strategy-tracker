import { describe, test, expect } from 'bun:test'
import { formatUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { matchIbFills, type IbExisting } from '../src/domain/ib/capture-match'
import { matchVrFills } from '../src/domain/vr/capture-match'

const D = '2026-11-09'
const TODAY = '2026-11-10'
const ex = (kind: IbExisting['kind'], shares: number, price: string, op: string | null = null, over: Partial<IbExisting> = {}): IbExisting =>
  ({ kind, side: 'buy', shares, price: parseUsd(price), filledOn: D, orderPrice: op === null ? null : parseUsd(op), ...over })
const inc = (shares: number, price: string, op?: string, over: Partial<RawFill> = {}): RawFill =>
  ({ side: 'buy', ticker: 'TQQQ', shares, price, date: D, ...(op === undefined ? {} : { orderPrice: op }), ...over })
// [shares, price, order price, cited price] per kept row, in screenshot order
const run = (existing: IbExisting[], incoming: RawFill[]) => {
  const m = matchIbFills(existing, incoming, TODAY)
  return { dropped: m.dropped, rows: m.rows.map((r) => [r.fill.shares, r.fill.price, r.fill.orderPrice ?? null, r.dupPrice === null ? null : formatUsd(r.dupPrice)]) }
}

describe('the spec table, an incoming fill against an entry of the same side and day', () => {
  const entry = (op: string | null) => [ex('booked', 3, '31.02', op)]

  test('same shares and price, order prices equal: dropped', () => {
    expect(run(entry('31.40'), [inc(3, '31.02', '31.40')])).toEqual({ dropped: 1, rows: [] })
  })

  test('same shares and price, either order price unknown: dropped', () => {
    expect(run(entry(null), [inc(3, '31.02', '31.40')])).toEqual({ dropped: 1, rows: [] })
    expect(run(entry('31.40'), [inc(3, '31.02')])).toEqual({ dropped: 1, rows: [] })
    expect(run(entry(null), [inc(3, '31.02')])).toEqual({ dropped: 1, rows: [] })
  })

  test('same shares and price, order prices both known and different: kept, unmarked', () => {
    expect(run(entry('31.40'), [inc(3, '31.02', '31.20')])).toEqual({ dropped: 0, rows: [[3, '31.02', '31.20', null]] })
  })

  test("same shares, another price, order prices equal: kept, marked with the entry's price", () => {
    expect(run(entry('31.40'), [inc(3, '31.03', '31.40')])).toEqual({ dropped: 0, rows: [[3, '31.03', '31.40', '31.02']] })
  })

  test('same shares, another price, either order price unknown: kept, marked', () => {
    expect(run(entry(null), [inc(3, '31.03', '31.40')]).rows).toEqual([[3, '31.03', '31.40', '31.02']])
    expect(run(entry('31.40'), [inc(3, '31.03')]).rows).toEqual([[3, '31.03', null, '31.02']])
    expect(run(entry(null), [inc(3, '31.03')]).rows).toEqual([[3, '31.03', null, '31.02']])
  })

  test('same shares, another price, order prices both known and different: kept, unmarked', () => {
    expect(run(entry('31.40'), [inc(3, '31.03', '31.20')])).toEqual({ dropped: 0, rows: [[3, '31.03', '31.20', null]] })
  })

  test('other shares, order prices both known and equal: kept, marked', () => {
    expect(run(entry('31.40'), [inc(8, '31.02', '31.40')])).toEqual({ dropped: 0, rows: [[8, '31.02', '31.40', '31.02']] })
  })

  test('other shares, either order price unknown: kept, unmarked', () => {
    expect(run(entry(null), [inc(8, '31.02', '31.40')]).rows).toEqual([[8, '31.02', '31.40', null]])
    expect(run(entry('31.40'), [inc(8, '31.02')]).rows).toEqual([[8, '31.02', null, null]])
    expect(run(entry(null), [inc(8, '31.02')]).rows).toEqual([[8, '31.02', null, null]])
  })

  test('other shares, order prices both known and different: kept, unmarked', () => {
    expect(run(entry('31.40'), [inc(8, '31.02', '31.20')])).toEqual({ dropped: 0, rows: [[8, '31.02', '31.20', null]] })
  })

  test('a waiting entry behaves as a booked one', () => {
    expect(run([ex('waiting', 3, '31.02', '31.40')], [inc(3, '31.02', '31.20')])).toEqual({ dropped: 0, rows: [[3, '31.02', '31.20', null]] })
  })
})

describe('a ladder day: one-share buys at one close, each with its own order price', () => {
  const ops = ['31.40', '31.20', '31.00', '30.80', '30.60']
  const fills = () => ops.map((o) => inc(1, '31.02', o))
  const booked = (n: number) => ops.slice(0, n).map((o) => ex('booked', 1, '31.02', o))

  test('a ladder day: five one-share buys at one close, each with its own order price, against the five booked assumed fills: all dropped', () => {
    expect(run(booked(5), fills())).toEqual({ dropped: 5, rows: [] })
  })

  test('the same ladder day against three booked fills: three dropped, two kept unmarked', () => {
    expect(run(booked(3), fills())).toEqual({ dropped: 3, rows: [[1, '31.02', '30.80', null], [1, '31.02', '30.60', null]] })
  })

  test('the same ladder day against nothing: five kept unmarked', () => {
    expect(run([], fills()).rows.map((r) => r[3])).toEqual([null, null, null, null, null])
  })

  test("other ladder rows at the same close than the booked ones: IB keeps both unmarked, VR marks both with the booked price", () => {
    const three = [ex('booked', 1, '31.02', '31.40'), ex('booked', 1, '31.02', '31.20'), ex('booked', 1, '31.02', '31.00')]
    const two = [inc(1, '31.02', '30.80'), inc(1, '31.02', '30.60')]
    expect(run(three, two)).toEqual({ dropped: 0, rows: [[1, '31.02', '30.80', null], [1, '31.02', '30.60', null]] })
    const vr = matchVrFills(three, two, TODAY)
    expect(vr.dropped).toBe(0)
    expect(vr.rows.map((r) => [r.fill.orderPrice, r.dupPrice === null ? null : formatUsd(r.dupPrice)])).toEqual([['30.80', '31.02'], ['30.60', '31.02']])
  })

  test('the fills dropped do not depend on the order of the rows', () => {
    const got = run(booked(3), [...fills()].reverse())
    expect(got.dropped).toBe(3)
    expect(got.rows).toHaveLength(2)
    expect(got.rows.every((r) => r[3] === null)).toBe(true)
  })
})

describe('rejected entries and twins', () => {
  test('a rejected entry marks only where both order prices are known', () => {
    expect(run([ex('rejected', 3, '31.02', '31.40')], [inc(3, '31.03', '31.40')]).rows).toEqual([[3, '31.03', '31.40', '31.02']])
    expect(run([ex('rejected', 3, '31.02', '31.40')], [inc(8, '31.02', '31.40')]).rows).toEqual([[8, '31.02', '31.40', '31.02']])
    expect(run([ex('rejected', 3, '31.02')], [inc(3, '31.03', '31.40')]).rows).toEqual([[3, '31.03', '31.40', null]])
    expect(run([ex('rejected', 3, '31.02', '31.40')], [inc(3, '31.03')]).rows).toEqual([[3, '31.03', null, null]])
    expect(run([ex('rejected', 3, '31.02', '31.40')], [inc(3, '31.02', '31.20')]).rows).toEqual([[3, '31.02', '31.20', null]])
  })

  test('a rejected entry still drops an equal fill', () => {
    expect(run([ex('rejected', 3, '31.02', '31.40')], [inc(3, '31.02', '31.40')])).toEqual({ dropped: 1, rows: [] })
  })

  test("two rows of one screenshot with one order price: the second is marked with the first's price", () => {
    expect(run([], [inc(3, '31.02', '31.40'), inc(3, '31.03', '31.40')]).rows).toEqual([[3, '31.02', '31.40', null], [3, '31.03', '31.40', '31.02']])
  })
})
