import { test, expect } from 'bun:test'
import { ibAssumeDay, ibJudgedOrders, ibJudgeTakeProfit } from '@st/strategies/infinite-buying'
import type {
  IbAssumedOutcome, IbAssumedRow, IbDayBar, IbDayPlace, IbOrder, IbOrderKind, IbOrderType, IbRemark, IbSeen, IbSentDay, IbTakeProfitJudgement,
} from '@st/strategies/infinite-buying'

const order = (side: 'buy' | 'sell', type: IbOrderType, kind: IbOrderKind, price: bigint | null, shares: number, remarks: IbRemark[] = []): IbOrder =>
  ({ side, type, kind, price, shares, remarks })
const DAY_HIGH: IbSeen = { by: 'day-high' }
const filled = (o: IbOrder, fillPrice: bigint, place: IbDayPlace = 'close', seen: IbSeen | null = null): IbAssumedRow =>
  ({ order: o, outcome: 'filled', fillPrice, place, seen, highReached: false })
const none = (o: IbOrder, outcome: IbAssumedOutcome): IbAssumedRow => ({ order: o, outcome, fillPrice: null, place: null, seen: null, highReached: false })
const outcomes = (rows: IbAssumedRow[]): IbAssumedOutcome[] => rows.map((r) => r.outcome)

test('a LOC buy fills at the close when the close is at or below its price', () => {
  const o = order('buy', 'loc', 'main', 314_000n, 12)
  expect(ibAssumeDay([o], 310_200n, null)).toEqual([filled(o, 310_200n)])
  expect(ibAssumeDay([o], 314_000n, null)).toEqual([filled(o, 314_000n)])
  expect(ibAssumeDay([o], 314_100n, null)).toEqual([none(o, 'not-filled')])
})

test('a LOC sell fills at the close when the close is at or above its price', () => {
  const o = order('sell', 'loc', 'quarter', 331_000n, 5)
  expect(ibAssumeDay([o], 331_000n, null)).toEqual([filled(o, 331_000n)])
  expect(ibAssumeDay([o], 335_500n, null)).toEqual([filled(o, 335_500n)])
  expect(ibAssumeDay([o], 330_900n, null)).toEqual([none(o, 'not-filled')])
})

test('the high does not decide a LOC order', () => {
  const buy = order('buy', 'loc', 'main', 314_000n, 12)
  const sell = order('sell', 'loc', 'take-profit', 331_000n, 15)
  expect(ibAssumeDay([buy, sell], 320_000n, 340_000n)).toEqual([
    none(buy, 'not-filled'),
    none(sell, 'not-filled'),
  ])
})

test('a MOC order always fills at the close', () => {
  const sell = order('sell', 'moc', 'reverse-sell', null, 4)
  const buy = order('buy', 'moc', 'reverse-buy', null, 2)
  expect(ibAssumeDay([sell], 287_300n, null)).toEqual([filled(sell, 287_300n)])
  expect(ibAssumeDay([sell], 100n, 291_000n)).toEqual([filled(sell, 100n)])
  expect(ibAssumeDay([buy], 287_300n, null)).toEqual([filled(buy, 287_300n)])
})

test('a limit sell fills at its own price when the high reached it', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  expect(ibAssumeDay([o], 350_000n, 362_000n)).toEqual([filled(o, 362_000n, 'before-close', DAY_HIGH)])
  expect(ibAssumeDay([o], 350_000n, 368_400n)).toEqual([filled(o, 362_000n, 'before-close', DAY_HIGH)])
  expect(ibAssumeDay([o], 350_000n, 361_900n)).toEqual([none(o, 'uncertain')])
})

test('a stored high alone decides the limit sell, whatever the close', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  expect(ibAssumeDay([o], 365_000n, 361_900n)).toEqual([none(o, 'uncertain')])
  expect(ibAssumeDay([o], 365_000n, 365_000n)).toEqual([filled(o, 362_000n, 'before-close', DAY_HIGH)])
})

test('without a stored high the limit sell goes by the close', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  expect(ibAssumeDay([o], 362_000n, null)).toEqual([filled(o, 362_000n, 'before-close')])
  expect(ibAssumeDay([o], 370_000n, null)).toEqual([filled(o, 362_000n, 'before-close')])
  expect(ibAssumeDay([o], 361_900n, null)).toEqual([none(o, 'uncertain')])
})

test('a limit buy is never assumed filled', () => {
  const o = order('buy', 'limit', 'main', 314_000n, 12)
  expect(ibAssumeDay([o], 310_200n, null)).toEqual([none(o, 'not-filled')])
  expect(ibAssumeDay([o], 310_200n, 320_000n)).toEqual([none(o, 'not-filled')])
})

test('a LOC or limit order with no price is not filled', () => {
  const rows = ibAssumeDay([
    order('buy', 'loc', 'main', null, 12),
    order('sell', 'loc', 'quarter', null, 5),
    order('sell', 'limit', 'take-profit', null, 15),
  ], 310_200n, 320_000n)
  expect(outcomes(rows)).toEqual(['not-filled', 'not-filled', 'not-filled'])
  expect(rows.map((r) => r.fillPrice)).toEqual([null, null, null])
})

test('either range remark keeps any order from being placed, whatever the close', () => {
  const day = [
    order('buy', 'loc', 'ladder', 200_000n, 1, ['below-range']),
    order('sell', 'loc', 'quarter', 400_000n, 5, ['above-range']),
    order('sell', 'limit', 'take-profit', 420_000n, 15, ['above-range']),
    order('buy', 'loc', 'main', 314_000n, 12, ['above-range']),
    order('sell', 'loc', 'quarter', 300_000n, 5, ['below-range']),
    order('sell', 'moc', 'reverse-sell', null, 4, ['above-range']),
    order('buy', 'loc', 'main', 314_000n, 12, ['big-number', 'below-range']),
  ]
  for (const close of [150_000n, 300_000n, 450_000n]) {
    for (const high of [460_000n, null]) expect(ibAssumeDay(day, close, high), `${close} ${high}`).toEqual(day.map((o) => none(o, 'not-placed')))
  }
})

test('the forced-minimum and big-number remarks change nothing', () => {
  const forced = order('buy', 'loc', 'main', 314_000n, 1, ['forced-minimum'])
  const big = order('buy', 'loc', 'main', 314_000n, 14, ['big-number'])
  const both = order('buy', 'loc', 'main', 314_000n, 1, ['forced-minimum', 'big-number'])
  expect(ibAssumeDay([forced, big, both], 310_200n, null)).toEqual([
    filled(forced, 310_200n),
    filled(big, 310_200n),
    filled(both, 310_200n),
  ])
  expect(outcomes(ibAssumeDay([forced, big, both], 314_100n, null))).toEqual(['not-filled', 'not-filled', 'not-filled'])
})

test('rows come back in the order given, one per order', () => {
  const day = [
    order('buy', 'loc', 'main', 718_000n, 3),
    order('buy', 'loc', 'average', 608_600n, 5),
    order('buy', 'loc', 'ladder', 555_500n, 1),
    order('buy', 'loc', 'ladder', 500_000n, 1),
    order('buy', 'loc', 'ladder', 454_500n, 1),
    order('sell', 'loc', 'quarter', 718_100n, 2),
    order('sell', 'limit', 'take-profit', 730_400n, 6),
  ]
  const rows = ibAssumeDay(day, 600_000n, 735_000n)
  expect(rows).toHaveLength(day.length)
  rows.forEach((r, i) => expect(r.order).toBe(day[i]!))
  expect(rows.map((r) => r.place)).toEqual(['close', 'close', null, null, null, null, 'before-close'])
  expect(rows.map((r) => [r.order.kind, r.outcome, r.fillPrice])).toEqual([
    ['main', 'filled', 600_000n],
    ['average', 'filled', 600_000n],
    ['ladder', 'not-filled', null],
    ['ladder', 'not-filled', null],
    ['ladder', 'not-filled', null],
    ['quarter', 'not-filled', null],
    ['take-profit', 'filled', 730_400n],
  ])
  expect(outcomes(ibAssumeDay([...day].reverse(), 600_000n, 725_000n))).toEqual([
    'uncertain', 'not-filled', 'not-filled', 'not-filled', 'not-filled', 'filled', 'filled',
  ])
  expect(ibAssumeDay([], 600_000n, null)).toEqual([])
})

test('a judgement decides the limit take-profit only: it fills at its price with its place, and every other row goes by the close', () => {
  const main = order('buy', 'loc', 'main', 480_000n, 12)
  const locTp = order('sell', 'loc', 'take-profit', 521_000n, 10)
  const quarter = order('sell', 'loc', 'quarter', 460_000n, 10)
  const tp = order('sell', 'limit', 'take-profit', 521_000n, 10)
  const seen: IbSeen = { by: 'candle', startAt: 1, session: 'post' }
  const judgement: IbTakeProfitJudgement = { order: tp, outcome: 'filled', place: 'after-close', seen }
  expect(ibAssumeDay([main, locTp, quarter, tp], 470_000n, 530_000n, judgement)).toEqual([
    filled(main, 470_000n), none(locTp, 'not-filled'), filled(quarter, 470_000n), filled(tp, 521_000n, 'after-close', seen),
  ])
})

test('a null close: a MOC fills with no price, a LOC is uncertain, a limit buy is not filled, out of range is not placed', () => {
  const moc = order('sell', 'moc', 'reverse-sell', null, 4)
  const loc = order('buy', 'loc', 'main', 314_000n, 12)
  const limitBuy = order('buy', 'limit', 'main', 314_000n, 12)
  const below = order('buy', 'loc', 'ladder', 200_000n, 1, ['below-range'])
  expect(ibAssumeDay([moc, loc, limitBuy, below], null, null)).toEqual([
    { order: moc, outcome: 'filled', fillPrice: null, place: 'close', seen: null, highReached: false },
    none(loc, 'uncertain'),
    none(limitBuy, 'not-filled'),
    none(below, 'not-placed'),
  ])
})

test('a null close: the limit take-profit is the judgement\'s, else uncertain, and the high is ignored', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  const seen: IbSeen = { by: 'candle', startAt: 1, session: 'regular' }
  const judgement: IbTakeProfitJudgement = { order: o, outcome: 'filled', place: 'before-close', seen }
  expect(ibAssumeDay([o], null, null, judgement)).toEqual([filled(o, 362_000n, 'before-close', seen)])
  expect(ibAssumeDay([o], null, null)).toEqual([none(o, 'uncertain')])
  expect(ibAssumeDay([o], null, 370_000n)).toEqual([none(o, 'uncertain')])
})

test('highReached: an uncertain take-profit whose price the day\'s high reached while another row was live', () => {
  const T = (h: number, m: number): number => Date.UTC(2026, 11, 7, h + 5, m) / 1000
  const tp = (price: bigint): IbOrder => order('sell', 'limit', 'take-profit', price, 10)
  const bar = (h: number, m: number, high: bigint): IbDayBar => ({ startAt: T(h, m), session: 'regular', high })
  const rows: IbSentDay[] = [[4, 30, 500_000n], [10, 0, 510_000n]].map(([h, m, p]) => ({ sentAt: T(h as number, m as number), cycleSeq: 1, orders: [tp(p as bigint)] }))
  const day = (bars: IbDayBar[], high: bigint, assumedHigh: bigint | null = high) => {
    const j = ibJudgeTakeProfit({ rows, bars, high, regularOpenAt: T(9, 30) })!
    return { judged: j.outcome, row: ibAssumeDay(ibJudgedOrders(rows, j), 505_000n, assumedHigh, j)[0] }
  }
  const unreached = [bar(9, 30, 498_000n)]
  expect(day(unreached, 514_000n)).toMatchObject({ judged: 'uncertain', row: { outcome: 'uncertain', highReached: true } })
  expect(day(unreached, 508_000n)).toMatchObject({ judged: 'uncertain', row: { outcome: 'uncertain', highReached: false } })
  expect(day([bar(10, 30, 510_000n)], 514_000n)).toMatchObject({ judged: 'filled', row: { outcome: 'filled', highReached: false } })
  expect(day(unreached, 514_000n, null)).toMatchObject({ row: { outcome: 'uncertain', highReached: false } })
})
