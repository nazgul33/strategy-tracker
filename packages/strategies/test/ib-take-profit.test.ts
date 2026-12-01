import { test, expect } from 'bun:test'
import { ibJudgeTakeProfit } from '@st/strategies/infinite-buying'
import type { IbDayBar, IbOrder, IbOrderType, IbRemark, IbSession } from '@st/strategies/infinite-buying'

/** Epoch seconds of that New York time on 2026-12-07 (EST, UTC-5). */
const T = (h: number, m: number): number => Date.UTC(2026, 11, 7, h + 5, m) / 1000
const OPEN = T(9, 30)
const PRICE = 521_000n

const tp = (price: bigint | null = PRICE, type: IbOrderType = 'limit', remarks: IbRemark[] = []): IbOrder =>
  ({ side: 'sell', type, kind: 'take-profit', price, shares: 10, remarks })
const bar = (h: number, m: number, session: IbSession, high: bigint): IbDayBar => ({ startAt: T(h, m), session, high })
const oneRow = (at: number, order: IbOrder = tp()) => [{ sentAt: at, cycleSeq: 1, orders: [order] }]
const judge = (bars: IbDayBar[], high: bigint | null = null, at = T(4, 30), order: IbOrder = tp()) =>
  ibJudgeTakeProfit({ rows: oneRow(at, order), bars, high, regularOpenAt: OPEN })

test('a regular candle that reached the price fills it before the close, seen in that candle', () => {
  expect(judge([bar(10, 0, 'regular', PRICE)])).toEqual({
    order: tp(), outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: T(10, 0), session: 'regular' },
  })
})

test('a high one myriadth below the price is not seen reaching it', () => {
  expect(judge([bar(10, 0, 'regular', PRICE - 1n)])).toEqual({ order: tp(), outcome: 'uncertain', place: null, seen: null })
})

test('a candle before the row was sent is in no window', () => {
  expect(judge([bar(4, 0, 'pre', 600_000n)])).toEqual({ order: tp(), outcome: 'uncertain', place: null, seen: null })
})

test('the candle that contains the moment the row was sent is in its window; the one before is not', () => {
  const inside = judge([bar(4, 30, 'pre', PRICE)])
  expect(inside?.outcome).toBe('filled')
  const before = judge([bar(4, 0, 'pre', PRICE)], null, T(4, 30))
  expect(before?.outcome).toBe('uncertain')
  const justBefore = judge([bar(4, 0, 'pre', PRICE)], null, T(4, 30) - 1)
  expect(justBefore?.outcome).toBe('filled')
})

test('a pre-market candle reaches the price before the close', () => {
  expect(judge([bar(8, 0, 'pre', PRICE)])).toMatchObject({
    outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: T(8, 0), session: 'pre' },
  })
})

test('a post candle alone fills it after the close; a regular candle that reached it first wins', () => {
  expect(judge([bar(17, 0, 'post', PRICE)])).toMatchObject({
    outcome: 'filled', place: 'after-close', seen: { by: 'candle', startAt: T(17, 0), session: 'post' },
  })
  expect(judge([bar(17, 0, 'post', PRICE), bar(15, 0, 'regular', PRICE)])).toMatchObject({
    outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: T(15, 0), session: 'regular' },
  })
})

test('the earliest candle that reached the price is the one seen, whatever the order of the list', () => {
  const bars = [bar(13, 0, 'regular', PRICE), bar(11, 0, 'regular', PRICE + 10n), bar(12, 0, 'regular', 0n)]
  expect(judge(bars)).toMatchObject({ seen: { by: 'candle', startAt: T(11, 0), session: 'regular' } })
})

test('the daily high decides when no candle did, for one row written before 09:30', () => {
  const low = [bar(10, 0, 'regular', 510_000n)]
  expect(judge(low, PRICE + 100n)).toEqual({ order: tp(), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
  expect(judge(low, PRICE)?.outcome).toBe('filled')
  expect(judge(low, PRICE - 1n)?.outcome).toBe('uncertain')
  expect(judge(low, null)?.outcome).toBe('uncertain')
})

test('a candle that reached the price is seen before the daily high is looked at, whatever the row\'s time', () => {
  const j = judge([bar(10, 0, 'regular', PRICE)], PRICE + 100n)
  expect(j).toMatchObject({ outcome: 'filled', seen: { by: 'candle', startAt: T(10, 0), session: 'regular' } })
})

test('the daily high does not decide for a row written at or after 09:30 while regular candles are stored', () => {
  const low = [bar(10, 0, 'regular', 510_000n)]
  expect(judge(low, PRICE + 100n, T(9, 45))?.outcome).toBe('uncertain')
  expect(judge(low, PRICE + 100n, OPEN)?.outcome).toBe('uncertain')
  expect(judge(low, PRICE + 100n, OPEN - 1)?.outcome).toBe('filled')
})

test('with no regular candle stored the daily high is put to the row, whenever it was written', () => {
  expect(judge([], PRICE, T(9, 45))).toEqual({ order: tp(), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
  expect(judge([bar(8, 0, 'pre', 500_000n)], PRICE, T(11, 0))?.seen).toEqual({ by: 'day-high' })
  expect(judge([], null)?.outcome).toBe('uncertain')
})

test('a post candle is looked at after the daily high', () => {
  const j = judge([bar(17, 0, 'post', PRICE), bar(10, 0, 'regular', 510_000n)], PRICE)
  expect(j).toMatchObject({ outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
})

test('only a placed limit take-profit is judged', () => {
  const reaching = [bar(10, 0, 'regular', 900_000n)]
  expect(judge(reaching, null, T(4, 30), tp(PRICE, 'loc'))).toBeNull()
  expect(judge(reaching, null, T(4, 30), tp(PRICE, 'limit', ['above-range']))).toBeNull()
  expect(judge(reaching, null, T(4, 30), tp(PRICE, 'limit', ['below-range']))).toBeNull()
  expect(judge(reaching, null, T(4, 30), tp(null))).toBeNull()
  const other: IbOrder = { side: 'sell', type: 'loc', kind: 'quarter', price: PRICE, shares: 5, remarks: [] }
  expect(judge(reaching, null, T(4, 30), other)).toBeNull()
  expect(ibJudgeTakeProfit({ rows: [], bars: reaching, high: null, regularOpenAt: OPEN })).toBeNull()
})

test('a row whose orders cannot be read takes no part', () => {
  const rows = [{ sentAt: T(4, 30), cycleSeq: 1, orders: null }]
  expect(ibJudgeTakeProfit({ rows, bars: [bar(10, 0, 'regular', 900_000n)], high: null, regularOpenAt: OPEN })).toBeNull()
})
