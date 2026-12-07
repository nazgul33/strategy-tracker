import { test, expect } from 'bun:test'
import { ibAssumeDay, ibJudgedOrders, ibJudgeTakeProfit } from '@st/strategies/infinite-buying'
import type { IbDayBar, IbOrder, IbOrderKind, IbOrderType, IbRemark, IbSeen, IbSentDay, IbSession, IbTakeProfitJudgement } from '@st/strategies/infinite-buying'

const T = (h: number, m: number): number => Date.UTC(2026, 11, 7, h + 5, m) / 1000
const OPEN = T(9, 30)

const order = (side: 'buy' | 'sell', type: IbOrderType, kind: IbOrderKind, price: bigint | null, shares: number, remarks: IbRemark[] = []): IbOrder =>
  ({ side, type, kind, price, shares, remarks })
const tp = (price: bigint): IbOrder => order('sell', 'limit', 'take-profit', price, 10)
const bar = (h: number, m: number, session: IbSession, high: bigint): IbDayBar => ({ startAt: T(h, m), session, high })
const row = (h: number, m: number, orders: IbOrder[] | null, cycleSeq: number | null = 1): IbSentDay => ({ sentAt: T(h, m), cycleSeq, orders })

test('a null close: a MOC fills with no price, a LOC is uncertain, a limit buy is not filled, out of range is not placed', () => {
  const moc = order('sell', 'moc', 'reverse-sell', null, 4)
  const loc = order('buy', 'loc', 'main', 314_000n, 12)
  const limitBuy = order('buy', 'limit', 'main', 314_000n, 12)
  const below = order('buy', 'loc', 'ladder', 200_000n, 1, ['below-range'])
  expect(ibAssumeDay([moc, loc, limitBuy, below], null, null)).toEqual([
    { order: moc, outcome: 'filled', fillPrice: null, place: 'close', seen: null, highReached: false },
    { order: loc, outcome: 'uncertain', fillPrice: null, place: null, seen: null, highReached: false },
    { order: limitBuy, outcome: 'not-filled', fillPrice: null, place: null, seen: null, highReached: false },
    { order: below, outcome: 'not-placed', fillPrice: null, place: null, seen: null, highReached: false },
  ])
})

test('a null close: the limit take-profit is the judgement\'s, else uncertain', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  const seen: IbSeen = { by: 'candle', startAt: 1, session: 'regular' }
  const filled: IbTakeProfitJudgement = { order: o, outcome: 'filled', place: 'before-close', seen }
  expect(ibAssumeDay([o], null, null, filled)[0]).toEqual({
    order: o, outcome: 'filled', fillPrice: 362_000n, place: 'before-close', seen, highReached: false,
  })
  expect(ibAssumeDay([o], null, null)[0]).toEqual({ order: o, outcome: 'uncertain', fillPrice: null, place: null, seen: null, highReached: false })
})

test('a null close ignores the high: an uncertain take-profit below the high is uncertain and not highReached', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  expect(ibAssumeDay([o], null, 370_000n)[0]).toEqual({ order: o, outcome: 'uncertain', fillPrice: null, place: null, seen: null, highReached: false })
})

test('highReached: an uncertain take-profit whose price the day\'s high reached while another row was live', () => {
  const rows = [row(4, 30, [tp(500_000n)]), row(10, 0, [tp(510_000n)])]
  const bars = [bar(9, 30, 'regular', 498_000n)]
  const j = ibJudgeTakeProfit({ rows, bars, high: 514_000n, regularOpenAt: OPEN })
  expect(j!.outcome).toBe('uncertain')
  expect(ibAssumeDay(ibJudgedOrders(rows, j), 505_000n, 514_000n, j)[0]).toMatchObject({ outcome: 'uncertain', highReached: true })

  const lower = ibJudgeTakeProfit({ rows, bars, high: 508_000n, regularOpenAt: OPEN })
  expect(lower!.outcome).toBe('uncertain')
  expect(ibAssumeDay(ibJudgedOrders(rows, lower), 505_000n, 508_000n, lower)[0]).toMatchObject({ outcome: 'uncertain', highReached: false })

  const filled = ibJudgeTakeProfit({ rows, bars: [bar(10, 30, 'regular', 510_000n)], high: 514_000n, regularOpenAt: OPEN })
  expect(filled!.outcome).toBe('filled')
  expect(ibAssumeDay(ibJudgedOrders(rows, filled), 505_000n, 514_000n, filled)[0]).toMatchObject({ outcome: 'filled', highReached: false })

  expect(ibAssumeDay(ibJudgedOrders(rows, j), 505_000n, null, j)[0]).toMatchObject({ outcome: 'uncertain', highReached: false })
})
