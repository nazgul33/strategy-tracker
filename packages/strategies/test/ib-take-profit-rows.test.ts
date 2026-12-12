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

test('a row that cannot be read was still sent: it closes the previous window and has no take-profit of its own', () => {
  const rows = [row(4, 30, [tp(P1)]), row(9, 0, null), row(11, 10, [tp(P2)])]
  expect(judge(rows, [bar(10, 0, 'regular', P1)])).toEqual({ order: tp(P2), outcome: 'uncertain', place: null, seen: null })
  expect(judge(rows, [bar(8, 30, 'pre', P1)])).toMatchObject({ order: tp(P1), outcome: 'filled' })
  expect(judge(rows, [bar(11, 0, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'filled' })
})

test('a row whose cycle number cannot be read takes part with no take-profit when the newest row\'s cycle is known: it closes the previous window', () => {
  const rows = [row(4, 30, [tp(P1)], 4), row(9, 0, null, null), row(11, 10, [tp(P2)], 4)]
  expect(judge(rows, [bar(10, 0, 'regular', P1)])).toEqual({ order: tp(P2), outcome: 'uncertain', place: null, seen: null })
  expect(judge(rows, [bar(8, 30, 'pre', P1)])).toMatchObject({ order: tp(P1), outcome: 'filled' })
  // Orders that can be read next to an unreadable cycle number are still not a take-profit of the cycle.
  const readable = [row(4, 30, [tp(P1)], 4), row(9, 0, [tp(P1)], null), row(11, 10, [tp(P2)], 4)]
  expect(judge(readable, [bar(10, 0, 'regular', P1)])).toMatchObject({ order: tp(P2), outcome: 'uncertain' })
})

test('a newest row that cannot be read leaves the day unjudged, whatever an earlier row reached', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, null)]
  expect(judge(rows, [bar(10, 0, 'regular', P1)])).toBeNull()
  expect(judge(rows, [], P1)).toBeNull()
  expect(ibJudgedOrders(rows, null)).toEqual([])
})

test('a newest row with no take-profit: the first row\'s price reached before it is judged, and its order is added', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main])]
  const j = judge(rows, [bar(10, 0, 'regular', P1)])
  expect(j).toMatchObject({ order: tp(P1), outcome: 'filled', place: 'before-close' })
  expect(ibJudgedOrders(rows, j)).toEqual([main, tp(P1)])
})

test('a newest row with no take-profit and nothing reached before it: no judgement, a post candle is no help, the list gains no take-profit', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main])]
  expect(judge(rows, [bar(10, 0, 'regular', 400_000n), bar(17, 0, 'post', 900_000n)])).toBeNull()
  expect(ibJudgedOrders(rows, judge(rows, []))).toEqual([main])
})

test('a LOC newest take-profit: an earlier row\'s reached limit replaces it, so the shares are sold once', () => {
  const loc = order('loc', 'take-profit', 530_000n)
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main, loc])]
  const j = judge(rows, [bar(10, 0, 'regular', P1)])
  expect(j).toMatchObject({ order: tp(P1), outcome: 'filled', place: 'before-close' })
  const orders = ibJudgedOrders(rows, j)
  expect(orders).toEqual([main, tp(P1)])
  const assumed = ibAssumeDay(orders, 540_000n, null, j)
  expect(assumed.filter((r) => r.order.kind === 'take-profit')).toHaveLength(1)
  expect(assumed.map((r) => [r.order.type, r.outcome, r.place])).toEqual([['loc', 'not-filled', null], ['limit', 'filled', 'before-close']])
})

test('a LOC newest take-profit and nothing reached: no judgement, the list is the newest row\'s and the LOC order goes by the close', () => {
  const loc = order('loc', 'take-profit', 530_000n)
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main, loc])]
  const j = judge(rows, [bar(10, 0, 'regular', 400_000n)])
  expect(j).toBeNull()
  const orders = ibJudgedOrders(rows, j)
  expect(orders).toEqual([main, loc])
  expect(ibAssumeDay(orders, 540_000n, 540_000n, j).map((r) => r.outcome)).toEqual(['not-filled', 'filled'])
})

test('a newest limit take-profit with a range remark is not placed; an earlier row\'s unreached price changes nothing', () => {
  const above: IbOrder = { ...tp(P2), remarks: ['above-range'] }
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [above])]
  const j = judge(rows, [bar(10, 0, 'regular', 400_000n)])
  expect(j).toBeNull()
  const orders = ibJudgedOrders(rows, j)
  expect(orders).toEqual([above])
  expect(ibAssumeDay(orders, 540_000n, 540_000n, j)[0]!.outcome).toBe('not-placed')
})

test('a newest limit take-profit with a range remark is replaced by an earlier row\'s reached one', () => {
  const above: IbOrder = { ...tp(P2), remarks: ['above-range'] }
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main, above])]
  const j = judge(rows, [bar(10, 0, 'regular', P1)])
  expect(j).toMatchObject({ order: tp(P1), outcome: 'filled' })
  expect(ibJudgedOrders(rows, j)).toEqual([main, tp(P1)])
})

test('a judgement about the newest row\'s own take-profit leaves the list as it is', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main, tp(P2)])]
  const reached = judge(rows, [bar(11, 30, 'regular', P2)])
  expect(reached).toMatchObject({ order: tp(P2), outcome: 'filled' })
  expect(ibJudgedOrders(rows, reached)).toEqual([main, tp(P2)])
  const uncertain = judge(rows, [])
  expect(uncertain).toMatchObject({ order: tp(P2), outcome: 'uncertain' })
  expect(ibJudgedOrders(rows, uncertain)).toEqual([main, tp(P2)])
})

test('the daily high with two rows decides only when no regular candle is stored, and for the newest take-profit', () => {
  expect(judge(TWO, [bar(10, 0, 'regular', 400_000n)], P1 + 1n)?.outcome).toBe('uncertain')
  expect(judge(TWO, [], P1 + 1n)).toEqual({ order: tp(P2), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
  expect(judge(TWO, [bar(8, 0, 'pre', 400_000n)], P2)).toMatchObject({ order: tp(P2), outcome: 'filled', seen: { by: 'day-high' } })
})

test('the daily high is not put to an earlier row when the newest row has no take-profit', () => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, [main])]
  expect(judge(rows, [], 530_000n)).toBeNull()
  expect(judge(rows, [bar(8, 0, 'pre', 400_000n)], 530_000n)).toBeNull()
})

test('ibJudgedOrders puts the judged order where the newest row\'s take-profit was and keeps the rest in place', () => {
  const j = judge(TWO, [bar(10, 0, 'regular', P1)])
  const rows = [row(4, 30, [main, tp(P1)]), row(11, 10, [main, tp(P2)])]
  const orders = ibJudgedOrders(rows, j)
  expect(orders).toEqual([main, tp(P1)])
  expect(ibJudgedOrders(rows, null)).toEqual([main, tp(P2)])
  expect(ibJudgedOrders([], null)).toEqual([])
  expect(ibJudgedOrders([row(4, 30, null)], j)).toEqual([])
})

test('ibJudgedOrders tells the judged order by identity: an equal but separate order of the newest row is replaced by it', () => {
  const first = tp(P1)
  const again = tp(P1)
  const rows = [row(4, 30, [first]), row(9, 0, [main]), row(11, 10, [main, again])]
  const j = judge(rows, [bar(8, 30, 'pre', P1)])
  expect(j?.order).toBe(first)
  const orders = ibJudgedOrders(rows, j)
  expect(orders).toEqual([main, first])
  expect(orders[1]).toBe(first)
  expect(orders[1]).not.toBe(again)
  const own = judge([row(4, 30, [first]), row(11, 10, [main, again])], [bar(11, 30, 'regular', P1)])
  expect(own?.order).toBe(again)
  expect(ibJudgedOrders([row(4, 30, [first]), row(11, 10, [main, again])], own)[1]).toBe(again)
})

const judgement = (outcome: 'filled' | 'uncertain', place: 'before-close' | 'after-close' | null): IbTakeProfitJudgement => ({
  order: tp(P1), outcome, place,
  seen: outcome === 'filled' ? { by: 'candle', startAt: T(17, 0), session: 'post' } : null,
})

test('ibAssumeDay: an after-close judgement fills the take-profit at its price with its place; the close rows are close', () => {
  const rows = ibAssumeDay([main, tp(P1)], 470_000n, 530_000n, judgement('filled', 'after-close'))
  expect(rows[0]).toEqual({ order: main, outcome: 'filled', fillPrice: 470_000n, place: 'close', seen: null, highReached: false })
  expect(rows[1]).toEqual({
    order: tp(P1), outcome: 'filled', fillPrice: P1, place: 'after-close', seen: { by: 'candle', startAt: T(17, 0), session: 'post' },
    highReached: false,
  })
})

test('ibAssumeDay: the judgement decides over the daily high, both ways', () => {
  const orders = [main, tp(P1)]
  expect(ibAssumeDay(orders, 470_000n, 530_000n, judgement('uncertain', null))[1]).toEqual({
    order: tp(P1), outcome: 'uncertain', fillPrice: null, place: null, seen: null, highReached: true,
  })
  expect(ibAssumeDay(orders, 470_000n, 400_000n, judgement('filled', 'before-close'))[1]).toMatchObject({ outcome: 'filled', fillPrice: P1, place: 'before-close' })
})

test('ibAssumeDay: with no judgement, undefined and null give today\'s rows', () => {
  const orders = [main, tp(P1)]
  const today = ibAssumeDay(orders, 470_000n, 530_000n)
  expect(ibAssumeDay(orders, 470_000n, 530_000n, undefined)).toEqual(today)
  expect(ibAssumeDay(orders, 470_000n, 530_000n, null)).toEqual(today)
  expect(today[1]).toEqual({ order: tp(P1), outcome: 'filled', fillPrice: P1, place: 'before-close', seen: { by: 'day-high' }, highReached: false })
})

test('ibAssumeDay: a judgement touches only the limit take-profit, not a LOC one or another kind', () => {
  const locTp = order('loc', 'take-profit', P1)
  const quarter = order('loc', 'quarter', 460_000n)
  const rows = ibAssumeDay([locTp, quarter, tp(P1)], 530_000n, null, judgement('uncertain', null))
  expect(rows.map((r) => r.outcome)).toEqual(['filled', 'filled', 'uncertain'])
  expect(rows.map((r) => r.place)).toEqual(['close', 'close', null])
})

test('a post candle in a window that is not the last one does not fill: only the last row\'s window is looked at', () => {
  const rows = [row(4, 30, [tp(P2)]), row(17, 30, [tp(P1)])]
  expect(judge(rows, [bar(16, 30, 'post', 510_000n)])).toEqual({ order: tp(P1), outcome: 'uncertain', place: null, seen: null })
})

test('two rows inside one candle: the candle belongs to the later row and the earlier row has an empty window', () => {
  const rows = [row(11, 5, [tp(P1)]), row(11, 20, [tp(P2)])]
  expect(judge(rows, [bar(11, 0, 'regular', P1)])).toMatchObject({ order: tp(P2), outcome: 'filled' })
  expect(judge(rows, [bar(11, 0, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'filled' })
  expect(judge([row(11, 5, [tp(P2)]), row(11, 20, [tp(P1)])], [bar(11, 0, 'regular', P2)])).toMatchObject({ order: tp(P1), outcome: 'uncertain' })
})

test('rows sent at the same moment: the later row in the list is the one at the broker', () => {
  const rows = [row(11, 10, [tp(P1)]), row(11, 10, [tp(P2)])]
  expect(judge(rows, [bar(11, 30, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'filled' })
  expect(judge(rows, [bar(11, 0, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'filled' })
})

test('a row sent at exactly the end of a candle: that candle stays with the row before it', () => {
  const rows = [row(4, 30, [tp(P1)]), row(10, 30, [tp(P2)])]
  expect(judge(rows, [bar(10, 0, 'regular', P1)])).toMatchObject({ order: tp(P1), outcome: 'filled' })
  expect(judge(rows, [bar(10, 0, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'uncertain' })
  expect(judge(rows, [bar(10, 30, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'filled' })
})

test('a row sent after the last candle of the day has an empty window', () => {
  const rows = [row(4, 30, [tp(P1)]), row(16, 0, [tp(P2)])]
  expect(judge(rows, [bar(15, 30, 'regular', P1)])).toMatchObject({ order: tp(P1), outcome: 'filled' })
  expect(judge(rows, [bar(15, 0, 'regular', P2)])).toMatchObject({ order: tp(P2), outcome: 'uncertain' })
})
