import { test, expect } from 'bun:test'
import { ibJudgeTakeProfit } from '@st/strategies/infinite-buying'
import type { IbDayBar, IbOrder, IbOrderType, IbRemark, IbSession, IbTakeProfitJudgement } from '@st/strategies/infinite-buying'

/** Epoch seconds of that New York time on 2026-12-07 (EST, UTC-5). */
const T = (h: number, m: number): number => Date.UTC(2026, 11, 7, h + 5, m) / 1000
const OPEN = T(9, 30)
const AT = T(4, 30)
const PRICE = 521_000n

const tp = (price: bigint | null = PRICE, type: IbOrderType = 'limit', remarks: IbRemark[] = []): IbOrder =>
  ({ side: 'sell', type, kind: 'take-profit', price, shares: 10, remarks })
const bar = (h: number, m: number, session: IbSession, high: bigint): IbDayBar => ({ startAt: T(h, m), session, high })
const oneRow = (at: number, order: IbOrder = tp()) => [{ sentAt: at, cycleSeq: 1, orders: [order] }]
const judge = (bars: IbDayBar[], high: bigint | null = null, at = AT, order: IbOrder = tp()) =>
  ibJudgeTakeProfit({ rows: oneRow(at, order), bars, high, regularOpenAt: OPEN })

const inCandle = (h: number, m: number, session: IbSession): IbTakeProfitJudgement => ({
  order: tp(), outcome: 'filled', place: session === 'post' ? 'after-close' : 'before-close', seen: { by: 'candle', startAt: T(h, m), session },
})
const AT_HIGH: IbTakeProfitJudgement = { order: tp(), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } }
const UNSURE: IbTakeProfitJudgement = { order: tp(), outcome: 'uncertain', place: null, seen: null }
const LOW = [bar(10, 0, 'regular', 510_000n)]

const CASES: [name: string, at: number, bars: IbDayBar[], high: bigint | null, want: IbTakeProfitJudgement][] = [
  ['a regular candle that reached the price', AT, [bar(10, 0, 'regular', PRICE)], null, inCandle(10, 0, 'regular')],
  ['a high one myriadth below the price is not seen reaching it', AT, [bar(10, 0, 'regular', PRICE - 1n)], null, UNSURE],
  ['the candle that contains the moment the row was sent', AT, [bar(4, 30, 'pre', PRICE)], null, inCandle(4, 30, 'pre')],
  ['the candle that ended as the row was sent is not in its window', AT, [bar(4, 0, 'pre', PRICE)], null, UNSURE],
  ['that candle, the row sent a second earlier', AT - 1, [bar(4, 0, 'pre', PRICE)], null, inCandle(4, 0, 'pre')],
  ['a pre-market candle fills before the close', AT, [bar(8, 0, 'pre', PRICE)], null, inCandle(8, 0, 'pre')],
  ['a post candle alone fills after the close', AT, [bar(17, 0, 'post', PRICE)], null, inCandle(17, 0, 'post')],
  ['a regular candle wins over a post one', AT, [bar(17, 0, 'post', PRICE), bar(15, 0, 'regular', PRICE)], null, inCandle(15, 0, 'regular')],
  ['the earliest candle that reached it, whatever the order of the list', AT,
    [bar(13, 0, 'regular', PRICE), bar(11, 0, 'regular', PRICE + 10n), bar(12, 0, 'regular', 0n)], null, inCandle(11, 0, 'regular')],
  ['the daily high above the price, when no candle reached it', AT, LOW, PRICE + 100n, AT_HIGH],
  ['the daily high at the price', AT, LOW, PRICE, AT_HIGH],
  ['the daily high one myriadth below the price', AT, LOW, PRICE - 1n, UNSURE],
  ['no daily high', AT, LOW, null, UNSURE],
  ['a reaching candle is seen before the daily high', AT, [bar(10, 0, 'regular', PRICE)], PRICE + 100n, inCandle(10, 0, 'regular')],
  ['a row sent after 09:30 with regular candles stored: the high does not decide', T(9, 45), LOW, PRICE + 100n, UNSURE],
  ['a row sent at 09:30: the high does not decide', OPEN, LOW, PRICE + 100n, UNSURE],
  ['a row sent a second before 09:30: the high decides', OPEN - 1, LOW, PRICE + 100n, AT_HIGH],
  ['no candle stored, a row sent after 09:30: the high decides', T(9, 45), [], PRICE, AT_HIGH],
  ['pre-market candles only, a row sent at 11:00: the high decides', T(11, 0), [bar(8, 0, 'pre', 500_000n)], PRICE, AT_HIGH],
  ['no candle and no high', AT, [], null, UNSURE],
  ['the daily high is looked at before a post candle', AT, [bar(17, 0, 'post', PRICE), ...LOW], PRICE, AT_HIGH],
]

test.each(CASES)('%s', (_name, at, bars, high, want) => {
  expect(judge(bars, high, at)).toEqual(want)
})

test('only a placed limit take-profit is judged', () => {
  const reaching = [bar(10, 0, 'regular', 900_000n)]
  expect(judge(reaching, null, AT, tp(PRICE, 'loc'))).toBeNull()
  expect(judge(reaching, null, AT, tp(PRICE, 'limit', ['above-range']))).toBeNull()
  expect(judge(reaching, null, AT, tp(PRICE, 'limit', ['below-range']))).toBeNull()
  expect(judge(reaching, null, AT, tp(null))).toBeNull()
  const other: IbOrder = { side: 'sell', type: 'loc', kind: 'quarter', price: PRICE, shares: 5, remarks: [] }
  expect(judge(reaching, null, AT, other)).toBeNull()
  expect(ibJudgeTakeProfit({ rows: [], bars: reaching, high: null, regularOpenAt: OPEN })).toBeNull()
})
