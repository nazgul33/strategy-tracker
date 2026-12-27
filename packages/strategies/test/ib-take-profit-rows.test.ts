import { test, expect } from 'bun:test'
import { ibAssumeDay, ibJudgedOrders, ibJudgeTakeProfit } from '@st/strategies/infinite-buying'
import type { IbAssumedOutcome, IbDayBar, IbDayPlace, IbOrder, IbOrderKind, IbOrderType, IbSentDay, IbSession, IbTakeProfitJudgement } from '@st/strategies/infinite-buying'

const T = (h: number, m: number): number => Date.UTC(2026, 11, 7, h + 5, m) / 1000
const OPEN = T(9, 30)
const P1 = 521_000n
const P2 = 500_000n

const order = (type: IbOrderType, kind: IbOrderKind, price: bigint | null, side: 'buy' | 'sell' = 'sell', shares = 10): IbOrder =>
  ({ side, type, kind, price, shares, remarks: [] })
const tp = (price: bigint): IbOrder => order('limit', 'take-profit', price)
const main = order('loc', 'main', 480_000n, 'buy', 12)
const loc = order('loc', 'take-profit', 530_000n)
const above: IbOrder = { ...tp(P2), remarks: ['above-range'] }
const bar = (h: number, m: number, session: IbSession, high: bigint): IbDayBar => ({ startAt: T(h, m), session, high })
const row = (h: number, m: number, orders: IbOrder[] | null, cycleSeq: number | null = 1): IbSentDay => ({ sentAt: T(h, m), cycleSeq, orders })
const judge = (rows: IbSentDay[], bars: IbDayBar[], high: bigint | null = null) => ibJudgeTakeProfit({ rows, bars, high, regularOpenAt: OPEN })

const inCandle = (price: bigint, h: number, m: number, session: IbSession = 'regular'): IbTakeProfitJudgement => ({
  order: tp(price), outcome: 'filled', place: session === 'post' ? 'after-close' : 'before-close', seen: { by: 'candle', startAt: T(h, m), session },
})
const atHigh = (price: bigint): IbTakeProfitJudgement => ({ order: tp(price), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
const unsure = (price: bigint): IbTakeProfitJudgement => ({ order: tp(price), outcome: 'uncertain', place: null, seen: null })

const TWO = [row(4, 30, [tp(P1)]), row(11, 10, [tp(P2)])]
const SWAPPED = [row(4, 30, [tp(P2)]), row(11, 10, [tp(P1)])]
const MAIN_LAST = [row(4, 30, [tp(P1)]), row(11, 10, [main])]
const MAIN_BETWEEN = [row(4, 30, [tp(P1)]), row(11, 10, [main]), row(14, 0, [tp(P2)])]
const UNREADABLE_BETWEEN = [row(4, 30, [tp(P1)]), row(9, 0, null), row(11, 10, [tp(P2)])]
const UNREADABLE_LAST = [row(4, 30, [tp(P1)]), row(11, 10, null)]
const SAME = [row(4, 30, [tp(P1)]), row(4, 33, [tp(P1)])]
const SAME_LATE = [row(4, 30, [tp(P1)]), row(11, 0, [tp(P1)])]
const LOW = [bar(10, 0, 'regular', 400_000n)]

const CASES: [name: string, rows: IbSentDay[], bars: IbDayBar[], high: bigint | null, want: IbTakeProfitJudgement | null][] = [
  ['a candle of the first window judges the first row', TWO, [bar(10, 0, 'regular', P1)], null, inCandle(P1, 10, 0)],
  ['the candle that contains the second row\'s moment is in the second window', TWO, [bar(11, 0, 'regular', 510_000n)], null, inCandle(P2, 11, 0)],
  ['a candle before the second window does not reach the second price', TWO, [bar(10, 30, 'regular', 510_000n)], null, unsure(P2)],
  ['a post candle is the last row\'s', TWO, [bar(17, 0, 'post', 505_000n)], null, inCandle(P2, 17, 0, 'post')],
  ['a post candle does not reach an earlier row\'s price', SWAPPED, [bar(17, 0, 'post', 505_000n)], null, unsure(P1)],
  ['a post candle in a window that is not the last one does not fill',
    [row(4, 30, [tp(P2)]), row(17, 30, [tp(P1)])], [bar(16, 30, 'post', 510_000n)], null, unsure(P1)],
  ['two rows inside one candle: the earlier row has an empty window',
    [row(11, 5, [tp(P2)]), row(11, 20, [tp(P1)])], [bar(11, 0, 'regular', P2)], null, unsure(P1)],
  ['rows sent at the same moment: the later one in the list is at the broker',
    [row(11, 10, [tp(P1)]), row(11, 10, [tp(P2)])], [bar(11, 30, 'regular', P2)], null, inCandle(P2, 11, 30)],
  ['a candle that ends as the second row is sent stays with the first',
    [row(4, 30, [tp(P1)]), row(10, 30, [tp(P2)])], [bar(10, 0, 'regular', P1)], null, inCandle(P1, 10, 0)],

  ['a row without a take-profit closes the window before it', MAIN_BETWEEN, [bar(11, 30, 'regular', P1)], null, unsure(P2)],
  ['before that row the first price still counts', MAIN_BETWEEN, [bar(10, 30, 'regular', P1)], null, inCandle(P1, 10, 30)],
  ['after that row the third one is judged', MAIN_BETWEEN, [bar(14, 0, 'regular', P2)], null, inCandle(P2, 14, 0)],
  ['a row of an earlier cycle is not judged',
    [row(4, 30, [tp(P1)], 3), row(11, 10, [tp(P2)], 4)], [bar(10, 0, 'regular', 900_000n)], null, unsure(P2)],
  ['a null cycle is not the newest row\'s number',
    [row(4, 30, [tp(P1)], null), row(11, 10, [tp(P2)], 1)], [bar(10, 0, 'regular', 900_000n)], null, unsure(P2)],
  ['a null cycle matches a null one',
    [row(4, 30, [tp(P1)], null), row(11, 10, [tp(P2)], null)], [bar(10, 0, 'regular', P1)], null, inCandle(P1, 10, 0)],
  ['a row that cannot be read closes the window before it', UNREADABLE_BETWEEN, [bar(10, 0, 'regular', P1)], null, unsure(P2)],
  ['before the unreadable row the first one is judged', UNREADABLE_BETWEEN, [bar(8, 30, 'pre', P1)], null, inCandle(P1, 8, 30, 'pre')],
  ['after the unreadable row the newest one is judged', UNREADABLE_BETWEEN, [bar(11, 0, 'regular', P2)], null, inCandle(P2, 11, 0)],
  ['a row whose cycle number cannot be read closes the window, and its readable orders are no take-profit',
    [row(4, 30, [tp(P1)], 4), row(9, 0, [tp(P1)], null), row(11, 10, [tp(P2)], 4)], [bar(10, 0, 'regular', P1)], null, unsure(P2)],

  ['a newest row that cannot be read: no judgement of a reached candle', UNREADABLE_LAST, [bar(10, 0, 'regular', P1)], null, null],
  ['a newest row that cannot be read: no judgement by the high', UNREADABLE_LAST, [], P1, null],
  ['a newest row with no take-profit and nothing reached before it: no judgement, a post candle is no help',
    MAIN_LAST, [bar(10, 0, 'regular', 400_000n), bar(17, 0, 'post', 900_000n)], null, null],
  ['the daily high is not put to an earlier row when the newest has no take-profit', MAIN_LAST, [], 530_000n, null],

  ['two rows with regular candles stored: the high does not decide', TWO, LOW, P1 + 1n, unsure(P2)],
  ['two rows with no candle: the high decides for the newest take-profit', TWO, [], P1 + 1n, atHigh(P2)],
  ['two rows with pre-market candles only: the high decides for the newest', TWO, [bar(8, 0, 'pre', 400_000n)], P2, atHigh(P2)],

  ['equal take-profits before 09:30 are one: the high alone fills', SAME, LOW, P1 + 1n, atHigh(P1)],
  ['equal take-profits: a candle before the second row counts', SAME_LATE, [bar(9, 0, 'pre', P1)], null, inCandle(P1, 9, 0, 'pre')],
  ['equal take-profits: a candle after the second row counts', SAME_LATE, [bar(12, 0, 'regular', P1)], null, inCandle(P1, 12, 0)],
  ['an unreadable row between two equal ones splits them',
    [row(4, 30, [tp(P1)]), row(4, 31, null), row(4, 33, [tp(P1)])], LOW, P1 + 1n, unsure(P1)],
  ['equal take-profits that are not consecutive (A, B, A) are three parts',
    [row(4, 30, [tp(P1)]), row(4, 31, [tp(P2)]), row(4, 33, [tp(P1)])], LOW, P1 + 1n, unsure(P1)],
]

test.each(CASES)('%s', (_name, rows, bars, high, want) => {
  expect(judge(rows, bars, high)).toEqual(want)
})

type Assumed = [IbOrderType, IbAssumedOutcome, IbDayPlace | null]
const NOT_BOUGHT: Assumed = ['loc', 'not-filled', null]
const SOLD: Assumed = ['limit', 'filled', 'before-close']
const REACHED = [bar(10, 0, 'regular', P1)]
const UNREACHED = [bar(10, 0, 'regular', 400_000n)]

// The earlier row always carries the take-profit at P1; `newest` is the list sent after it.
const LISTS: [name: string, newest: IbOrder[], bars: IbDayBar[], want: IbTakeProfitJudgement | null, orders: IbOrder[], assumed: Assumed[]][] = [
  ['no newest take-profit: the reached earlier one is added', [main], REACHED, inCandle(P1, 10, 0), [main, tp(P1)], [NOT_BOUGHT, SOLD]],
  ['a LOC newest take-profit is replaced, so the shares are sold once', [main, loc], REACHED, inCandle(P1, 10, 0), [main, tp(P1)], [NOT_BOUGHT, SOLD]],
  ['a LOC newest take-profit, nothing reached: it goes by the close', [main, loc], UNREACHED, null, [main, loc],
    [NOT_BOUGHT, ['loc', 'filled', 'close']]],
  ['a range-remarked newest take-profit is not placed', [above], UNREACHED, null, [above], [['limit', 'not-placed', null]]],
  ['a range-remarked newest take-profit is replaced by a reached one', [main, above], REACHED, inCandle(P1, 10, 0), [main, tp(P1)], [NOT_BOUGHT, SOLD]],
  ['a judgement about the newest take-profit leaves the list', [main, tp(P2)], [bar(11, 30, 'regular', P2)], inCandle(P2, 11, 30), [main, tp(P2)],
    [NOT_BOUGHT, SOLD]],
  ['an uncertain one leaves it too', [main, tp(P2)], [], unsure(P2), [main, tp(P2)], [NOT_BOUGHT, ['limit', 'uncertain', null]]],
]

test.each(LISTS)('the list to assume from: %s', (_name, newest, bars, want, orders, assumed) => {
  const rows = [row(4, 30, [tp(P1)]), row(11, 10, newest)]
  const j = judge(rows, bars)
  expect(j).toEqual(want)
  const list = ibJudgedOrders(rows, j)
  expect(list).toEqual(orders)
  expect(ibAssumeDay(list, 540_000n, null, j).map((r) => [r.order.type, r.outcome, r.place])).toEqual(assumed)
})

test('ibJudgedOrders puts the judged order where the newest row\'s take-profit was and keeps the rest in place', () => {
  const j = judge(TWO, [bar(10, 0, 'regular', P1)])
  const rows = [row(4, 30, [main, tp(P1)]), row(11, 10, [main, tp(P2)])]
  expect(ibJudgedOrders(rows, j)).toEqual([main, tp(P1)])
  expect(ibJudgedOrders(rows, null)).toEqual([main, tp(P2)])
  expect(ibJudgedOrders([], null)).toEqual([])
  expect(ibJudgedOrders([row(4, 30, null)], j)).toEqual([])
  expect(ibJudgedOrders(UNREADABLE_LAST, null)).toEqual([])
})

test('the judged order is the very order of its row: the later one of equal rows, the earlier one when another row came between', () => {
  const later = SAME[1]!.orders![0]!
  expect(judge(SAME, LOW, P1 + 1n)!.order).toBe(later)
  expect(judge(SAME_LATE, [bar(9, 0, 'pre', P1)])!.order).toBe(SAME_LATE[1]!.orders![0]!)
  const merged = ibJudgedOrders(SAME, judge(SAME, [bar(10, 0, 'regular', P1)]))
  expect(merged).toEqual([tp(P1)])
  expect(merged[0]).toBe(later)

  const first = tp(P1)
  const again = tp(P1)
  const rows = [row(4, 30, [first]), row(9, 0, [main]), row(11, 10, [main, again])]
  const j = judge(rows, [bar(8, 30, 'pre', P1)])
  expect(j?.order).toBe(first)
  const orders = ibJudgedOrders(rows, j)
  expect(orders).toEqual([main, first])
  expect(orders[1]).toBe(first)
  expect(orders[1]).not.toBe(again)
  const last = [row(4, 30, [first]), row(11, 10, [main, again])]
  const own = judge(last, [bar(11, 30, 'regular', P1)])
  expect(own?.order).toBe(again)
  expect(ibJudgedOrders(last, own)[1]).toBe(again)
})
