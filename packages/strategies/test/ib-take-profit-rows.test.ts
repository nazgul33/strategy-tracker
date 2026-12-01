import { test, expect } from 'bun:test'
import { ibAssumeDay, ibJudgedOrders, ibJudgeTakeProfit } from '@st/strategies/infinite-buying'
import type { IbDayBar, IbOrder, IbOrderKind, IbOrderType, IbSentDay, IbSession, IbTakeProfitJudgement } from '@st/strategies/infinite-buying'

const T = (h: number, m: number): number => Date.UTC(2026, 11, 7, h + 5, m) / 1000
const OPEN = T(9, 30)
const P1 = 521_000n
const P2 = 500_000n

const order = (type: IbOrderType, kind: IbOrderKind, price: bigint | null, side: 'buy' | 'sell' = 'sell', shares = 10): IbOrder =>
  ({ side, type, kind, price, shares, remarks: [] })
const tp = (price: bigint | null): IbOrder => order('limit', 'take-profit', price)
const main = order('loc', 'main', 480_000n, 'buy', 12)
const bar = (h: number, m: number, session: IbSession, high: bigint): IbDayBar => ({ startAt: T(h, m), session, high })
const row = (h: number, m: number, orders: IbOrder[] | null, cycleSeq: number | null = 1): IbSentDay => ({ sentAt: T(h, m), cycleSeq, orders })
const judge = (rows: IbSentDay[], bars: IbDayBar[], high: bigint | null = null) => ibJudgeTakeProfit({ rows, bars, high, regularOpenAt: OPEN })

const TWO = [row(4, 30, [tp(P1)]), row(11, 10, [tp(P2)])]

test('two rows: a candle of the first window that reached the first price judges the first row', () => {
  const j = judge(TWO, [bar(10, 0, 'regular', P1)])
  expect(j).toEqual({ order: tp(P1), outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: T(10, 0), session: 'regular' } })
})

test('two rows: the candle that contains the second row\'s moment is in the second window', () => {
  const j = judge(TWO, [bar(11, 0, 'regular', 510_000n)])
  expect(j).toEqual({ order: tp(P2), outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: T(11, 0), session: 'regular' } })
})

test('two rows: a candle before the second window does not reach the second price', () => {
  expect(judge(TWO, [bar(10, 30, 'regular', 510_000n)])).toEqual({ order: tp(P2), outcome: 'uncertain', place: null, seen: null })
})

test('two rows: a post candle is the last row\'s only', () => {
  expect(judge(TWO, [bar(17, 0, 'post', 505_000n)])).toEqual({
    order: tp(P2), outcome: 'filled', place: 'after-close', seen: { by: 'candle', startAt: T(17, 0), session: 'post' },
  })
  const first = [row(4, 30, [tp(P2)]), row(11, 10, [tp(P1)])]
  expect(judge(first, [bar(17, 0, 'post', 505_000n)])?.outcome).toBe('uncertain')
})

test('two rows: step 1 is tried for every row before the daily high is considered', () => {
  const j = judge(TWO, [bar(11, 30, 'regular', P2)], P1 + 1n)
  expect(j).toMatchObject({ order: tp(P2), seen: { by: 'candle', startAt: T(11, 30), session: 'regular' } })
})

test('a row without a take-profit closes the previous row\'s window', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main]), row(14, 0, [tp(P2)])]
  expect(judge(rows, [bar(11, 30, 'regular', P1)])).toMatchObject({ order: tp(P2), outcome: 'uncertain' })
  expect(judge(rows, [bar(10, 30, 'regular', P1)])).toMatchObject({ order: tp(P1), outcome: 'filled' })
  expect(judge(rows, [bar(14, 0, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'filled' })
})

test('a row of an earlier cycle is not judged, and a null cycle matches only null', () => {
  const rows = [row(4, 30, [tp(P1)], 3), row(11, 10, [tp(P2)], 4)]
  expect(judge(rows, [bar(10, 0, 'regular', 900_000n)])).toMatchObject({ order: tp(P2), outcome: 'uncertain' })
  const nulls = [row(4, 30, [tp(P1)], null), row(11, 10, [tp(P2)], 1)]
  expect(judge(nulls, [bar(10, 0, 'regular', 900_000n)])).toMatchObject({ order: tp(P2), outcome: 'uncertain' })
  const both = [row(4, 30, [tp(P1)], null), row(11, 10, [tp(P2)], null)]
  expect(judge(both, [bar(10, 0, 'regular', P1)])).toMatchObject({ order: tp(P1), outcome: 'filled' })
})

test('a row that cannot be read takes no part, so it does not close a window', () => {
  const rows = [row(4, 30, [tp(P1)]), row(9, 0, null), row(11, 10, [tp(P2)])]
  expect(judge(rows, [bar(10, 0, 'regular', P1)])).toMatchObject({ order: tp(P1), outcome: 'filled' })
})

test('a newest row with no take-profit: the first row\'s price reached before it is judged, and its order is added', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main])]
  const j = judge(rows, [bar(10, 0, 'regular', P1)])
  expect(j).toMatchObject({ order: tp(P1), outcome: 'filled', place: 'before-close' })
  expect(ibJudgedOrders(rows, j)).toEqual([main, tp(P1)])
})

test('a newest row with no take-profit and nothing reached: uncertain for the newest take-profit that takes part, a post candle is no help', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main])]
  expect(judge(rows, [bar(17, 0, 'post', 900_000n)])).toEqual({ order: tp(P1), outcome: 'uncertain', place: null, seen: null })
})

test('the daily high with two rows decides only when no regular candle is stored, and for the newest take-profit', () => {
  expect(judge(TWO, [bar(10, 0, 'regular', 400_000n)], P1 + 1n)?.outcome).toBe('uncertain')
  expect(judge(TWO, [], P1 + 1n)).toEqual({ order: tp(P2), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
  expect(judge(TWO, [bar(8, 0, 'pre', 400_000n)], P2)).toMatchObject({ order: tp(P2), outcome: 'filled', seen: { by: 'day-high' } })
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main])]
  expect(judge(rows, [], P1)).toMatchObject({ order: tp(P1), outcome: 'filled', seen: { by: 'day-high' } })
})

test('ibJudgedOrders replaces the newest row\'s take-profit by the judged one and keeps the rest in place', () => {
  const j = judge(TWO, [bar(10, 0, 'regular', P1)])
  const rows = [row(4, 30, [main, tp(P1)]), row(11, 10, [main, tp(P2)])]
  const orders = ibJudgedOrders(rows, j)
  expect(orders).toEqual([main, tp(P1)])
  expect(ibJudgedOrders(rows, null)).toEqual([main, tp(P2)])
  expect(ibJudgedOrders([], null)).toEqual([])
  expect(ibJudgedOrders([row(4, 30, null)], j)).toEqual([])
})

const judgement = (outcome: 'filled' | 'uncertain', place: 'before-close' | 'after-close' | null): IbTakeProfitJudgement => ({
  order: tp(P1), outcome, place,
  seen: outcome === 'filled' ? { by: 'candle', startAt: T(17, 0), session: 'post' } : null,
})

test('ibAssumeDay: an after-close judgement fills the take-profit at its price with its place; the close rows are close', () => {
  const rows = ibAssumeDay([main, tp(P1)], 470_000n, 530_000n, judgement('filled', 'after-close'))
  expect(rows[0]).toEqual({ order: main, outcome: 'filled', fillPrice: 470_000n, place: 'close', seen: null })
  expect(rows[1]).toEqual({
    order: tp(P1), outcome: 'filled', fillPrice: P1, place: 'after-close', seen: { by: 'candle', startAt: T(17, 0), session: 'post' },
  })
})

test('ibAssumeDay: the judgement decides over the daily high, both ways', () => {
  const orders = [main, tp(P1)]
  expect(ibAssumeDay(orders, 470_000n, 530_000n, judgement('uncertain', null))[1]).toEqual({
    order: tp(P1), outcome: 'uncertain', fillPrice: null, place: null, seen: null,
  })
  expect(ibAssumeDay(orders, 470_000n, 400_000n, judgement('filled', 'before-close'))[1]).toMatchObject({ outcome: 'filled', fillPrice: P1, place: 'before-close' })
})

test('ibAssumeDay: with no judgement, undefined and null give today\'s rows', () => {
  const orders = [main, tp(P1)]
  const today = ibAssumeDay(orders, 470_000n, 530_000n)
  expect(ibAssumeDay(orders, 470_000n, 530_000n, undefined)).toEqual(today)
  expect(ibAssumeDay(orders, 470_000n, 530_000n, null)).toEqual(today)
  expect(today[1]).toEqual({ order: tp(P1), outcome: 'filled', fillPrice: P1, place: 'before-close', seen: { by: 'day-high' } })
})

test('ibAssumeDay: a judgement touches only the limit take-profit, not a LOC one or another kind', () => {
  const locTp = order('loc', 'take-profit', P1)
  const quarter = order('loc', 'quarter', 460_000n)
  const rows = ibAssumeDay([locTp, quarter, tp(P1)], 530_000n, null, judgement('uncertain', null))
  expect(rows.map((r) => r.outcome)).toEqual(['filled', 'filled', 'uncertain'])
  expect(rows.map((r) => r.place)).toEqual(['close', 'close', null])
})
