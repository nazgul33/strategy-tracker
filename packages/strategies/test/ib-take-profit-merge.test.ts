import { test, expect } from 'bun:test'
import { ibJudgedOrders, ibJudgeTakeProfit } from '@st/strategies/infinite-buying'
import type { IbDayBar, IbOrder, IbSentDay, IbSession } from '@st/strategies/infinite-buying'

const T = (h: number, m: number): number => Date.UTC(2026, 11, 7, h + 5, m) / 1000
const OPEN = T(9, 30)
const P1 = 521_000n
const P2 = 500_000n

const tp = (price: bigint | null): IbOrder => ({ side: 'sell', type: 'limit', kind: 'take-profit', price, shares: 10, remarks: [] })
const bar = (h: number, m: number, session: IbSession, high: bigint): IbDayBar => ({ startAt: T(h, m), session, high })
const row = (h: number, m: number, orders: IbOrder[] | null, cycleSeq: number | null = 1): IbSentDay => ({ sentAt: T(h, m), cycleSeq, orders })
const judge = (rows: IbSentDay[], bars: IbDayBar[], high: bigint | null = null) => ibJudgeTakeProfit({ rows, bars, high, regularOpenAt: OPEN })

const SAME = [row(4, 30, [tp(P1)]), row(4, 33, [tp(P1)])]

test('two rows with the same take-profit before 09:30 and a price only the day\'s high shows: filled by the day\'s high', () => {
  const j = judge(SAME, [bar(10, 0, 'regular', 400_000n)], P1 + 1n)
  expect(j).toEqual({ order: tp(P1), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
  expect(j!.order).toBe(SAME[1]!.orders![0])
})

test('a second row with another take-profit keeps the day uncertain', () => {
  const j = judge([row(4, 30, [tp(P1)]), row(4, 33, [tp(P2)])], [bar(10, 0, 'regular', 400_000n)], P1 + 1n)
  expect(j).toEqual({ order: tp(P2), outcome: 'uncertain', place: null, seen: null })
})

test('a merged part\'s candles before and after the second row both count for rule 1', () => {
  const late = [row(4, 30, [tp(P1)]), row(11, 0, [tp(P1)])]
  const early = judge(late, [bar(9, 0, 'pre', P1)])
  expect(early).toMatchObject({ outcome: 'filled', seen: { by: 'candle', startAt: T(9, 0), session: 'pre' } })
  expect(early!.order).toBe(late[1]!.orders![0])
  expect(judge(late, [bar(12, 0, 'regular', P1)])).toMatchObject({
    outcome: 'filled', seen: { by: 'candle', startAt: T(12, 0), session: 'regular' },
  })
})

test('an unreadable row between two equal ones splits them', () => {
  const rows = [row(4, 30, [tp(P1)]), row(4, 31, null), row(4, 33, [tp(P1)])]
  expect(judge(rows, [bar(10, 0, 'regular', 400_000n)], P1 + 1n)).toMatchObject({ outcome: 'uncertain' })
})

test('equal take-profits that are not consecutive (A, B, A) are three parts: a price only the day\'s high shows stays uncertain', () => {
  const rows = [row(4, 30, [tp(P1)]), row(4, 31, [tp(P2)]), row(4, 33, [tp(P1)])]
  expect(judge(rows, [bar(10, 0, 'regular', 400_000n)], P1 + 1n)).toEqual({ order: tp(P1), outcome: 'uncertain', place: null, seen: null })
})

test('ibJudgedOrders keeps the newest row\'s list', () => {
  const j = judge(SAME, [bar(10, 0, 'regular', P1)])
  const out = ibJudgedOrders(SAME, j)
  expect(out).toEqual([tp(P1)])
  expect(out[0]).toBe(SAME[1]!.orders![0])
})
