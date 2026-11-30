import { test, expect } from 'bun:test'
import { IB_ENGINE_VERSION, ibAssumeDay } from '@st/strategies/infinite-buying'
import type { IbAssumedOutcome, IbAssumedRow, IbExplainCode, IbOrder, IbOrderKind, IbOrderType, IbRemark } from '@st/strategies/infinite-buying'

const order = (side: 'buy' | 'sell', type: IbOrderType, kind: IbOrderKind, price: bigint | null, shares: number, remarks: IbRemark[] = []): IbOrder =>
  ({ side, type, kind, price, shares, remarks })
const outcomes = (rows: IbAssumedRow[]): IbAssumedOutcome[] => rows.map((r) => r.outcome)

test('a LOC buy fills at the close when the close is at or below its price', () => {
  const o = order('buy', 'loc', 'main', 314_000n, 12)
  expect(ibAssumeDay([o], 310_200n, null)).toEqual([{ order: o, outcome: 'filled', fillPrice: 310_200n }])
  expect(ibAssumeDay([o], 314_000n, null)[0]!.outcome).toBe('filled')
  expect(ibAssumeDay([o], 314_100n, null)).toEqual([{ order: o, outcome: 'not-filled', fillPrice: null }])
})

test('a LOC sell fills at the close when the close is at or above its price', () => {
  const o = order('sell', 'loc', 'quarter', 331_000n, 5)
  expect(ibAssumeDay([o], 331_000n, null)).toEqual([{ order: o, outcome: 'filled', fillPrice: 331_000n }])
  expect(ibAssumeDay([o], 335_500n, null)).toEqual([{ order: o, outcome: 'filled', fillPrice: 335_500n }])
  expect(ibAssumeDay([o], 330_900n, null)).toEqual([{ order: o, outcome: 'not-filled', fillPrice: null }])
})

test('the high does not decide a LOC order', () => {
  const buy = order('buy', 'loc', 'main', 314_000n, 12)
  const sell = order('sell', 'loc', 'take-profit', 331_000n, 15)
  expect(ibAssumeDay([buy, sell], 320_000n, 340_000n)).toEqual([
    { order: buy, outcome: 'not-filled', fillPrice: null },
    { order: sell, outcome: 'not-filled', fillPrice: null },
  ])
})

test('a MOC order always fills at the close', () => {
  const sell = order('sell', 'moc', 'reverse-sell', null, 4)
  const buy = order('buy', 'moc', 'reverse-buy', null, 2)
  expect(ibAssumeDay([sell], 287_300n, null)).toEqual([{ order: sell, outcome: 'filled', fillPrice: 287_300n }])
  expect(ibAssumeDay([sell], 100n, 291_000n)).toEqual([{ order: sell, outcome: 'filled', fillPrice: 100n }])
  expect(ibAssumeDay([buy], 287_300n, null)).toEqual([{ order: buy, outcome: 'filled', fillPrice: 287_300n }])
})

test('a limit sell fills at its own price when the high reached it', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  expect(ibAssumeDay([o], 350_000n, 362_000n)).toEqual([{ order: o, outcome: 'filled', fillPrice: 362_000n }])
  expect(ibAssumeDay([o], 350_000n, 368_400n)).toEqual([{ order: o, outcome: 'filled', fillPrice: 362_000n }])
  expect(ibAssumeDay([o], 350_000n, 361_900n)).toEqual([{ order: o, outcome: 'uncertain', fillPrice: null }])
})

test('a stored high alone decides the limit sell, whatever the close', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  expect(ibAssumeDay([o], 365_000n, 361_900n)).toEqual([{ order: o, outcome: 'uncertain', fillPrice: null }])
  expect(ibAssumeDay([o], 365_000n, 365_000n)).toEqual([{ order: o, outcome: 'filled', fillPrice: 362_000n }])
})

test('without a stored high the limit sell goes by the close', () => {
  const o = order('sell', 'limit', 'take-profit', 362_000n, 15)
  expect(ibAssumeDay([o], 362_000n, null)).toEqual([{ order: o, outcome: 'filled', fillPrice: 362_000n }])
  expect(ibAssumeDay([o], 370_000n, null)).toEqual([{ order: o, outcome: 'filled', fillPrice: 362_000n }])
  expect(ibAssumeDay([o], 361_900n, null)).toEqual([{ order: o, outcome: 'uncertain', fillPrice: null }])
})

test('a limit buy is never assumed filled', () => {
  const o = order('buy', 'limit', 'main', 314_000n, 12)
  expect(ibAssumeDay([o], 310_200n, null)).toEqual([{ order: o, outcome: 'not-filled', fillPrice: null }])
  expect(ibAssumeDay([o], 310_200n, 320_000n)).toEqual([{ order: o, outcome: 'not-filled', fillPrice: null }])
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

test('an order outside the acceptance range is not placed, whatever the close', () => {
  const buy = order('buy', 'loc', 'ladder', 200_000n, 1, ['below-range'])
  const sell = order('sell', 'loc', 'quarter', 400_000n, 5, ['above-range'])
  const limit = order('sell', 'limit', 'take-profit', 420_000n, 15, ['above-range'])
  for (const close of [150_000n, 300_000n, 450_000n]) {
    expect(ibAssumeDay([buy, sell, limit], close, 460_000n)).toEqual([
      { order: buy, outcome: 'not-placed', fillPrice: null },
      { order: sell, outcome: 'not-placed', fillPrice: null },
      { order: limit, outcome: 'not-placed', fillPrice: null },
    ])
    expect(outcomes(ibAssumeDay([buy, sell, limit], close, null))).toEqual(['not-placed', 'not-placed', 'not-placed'])
  }
})

test('either range remark keeps any order from being placed', () => {
  const rows = ibAssumeDay([
    order('buy', 'loc', 'main', 314_000n, 12, ['above-range']),
    order('sell', 'loc', 'quarter', 300_000n, 5, ['below-range']),
    order('sell', 'moc', 'reverse-sell', null, 4, ['above-range']),
    order('buy', 'loc', 'main', 314_000n, 12, ['big-number', 'below-range']),
  ], 310_200n, null)
  expect(outcomes(rows)).toEqual(['not-placed', 'not-placed', 'not-placed', 'not-placed'])
  expect(rows.map((r) => r.fillPrice)).toEqual([null, null, null, null])
})

test('the forced-minimum and big-number remarks change nothing', () => {
  const forced = order('buy', 'loc', 'main', 314_000n, 1, ['forced-minimum'])
  const big = order('buy', 'loc', 'main', 314_000n, 14, ['big-number'])
  const both = order('buy', 'loc', 'main', 314_000n, 1, ['forced-minimum', 'big-number'])
  expect(ibAssumeDay([forced, big, both], 310_200n, null)).toEqual([
    { order: forced, outcome: 'filled', fillPrice: 310_200n },
    { order: big, outcome: 'filled', fillPrice: 310_200n },
    { order: both, outcome: 'filled', fillPrice: 310_200n },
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

test('the engine version is 3 and the assumption steps are explain codes', () => {
  const codes: IbExplainCode[] = ['assumed-day', 'assumed-fill', 'assumed-uncertain']
  expect(IB_ENGINE_VERSION).toBe(3)
  expect(codes).toHaveLength(3)
})
