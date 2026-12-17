import { describe, test, expect } from 'bun:test'
import { renderIbOrders, type IbOrderLine, type IbOrdersView } from '../src/ib'

const order = (side: 'buy' | 'sell', type: IbOrderLine['type'], kind: string, price: bigint | null, shares: number): IbOrderLine =>
  ({ side, type, kind, price, shares, remarks: [] })

const REVERSE: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', provisional: false, cycleSeq: 2,
  kind: 'reverse', reverseDay: 1, reverseEnteredOn: '2026-12-08', reverseReason: 't',
  t: '17.500', splits: 20, starPpm: null, starPrice: 640_000n,
  ref: { price: 600_000n, source: 'premarket' }, lastClose: 598_000n,
  shares: 8, avg: 608_600n, cashCents: 513_120,
  orders: [order('sell', 'moc', 'reverse-sell', null, 2), order('buy', 'loc', 'reverse-buy', 640_000n, 1)],
  warnings: [], assumedSplits: [], assumedDays: [],
}

const text = (v: IbOrdersView, lang: 'en' | 'ko' = 'en') => renderIbOrders(v, lang).join('\n')

describe('the reverse day line with no entry day', () => {
  test('a reverse day with no entry day leaves "since" out', () => {
    const noWhy = text({ ...REVERSE, reverseEnteredOn: null, reverseReason: null })
    const why = text({ ...REVERSE, reverseEnteredOn: null })
    const ko = text({ ...REVERSE, reverseEnteredOn: null, reverseReason: null }, 'ko')
    expect(noWhy.split('\n')).toContain('Mode: reverse day 1')
    expect(why.split('\n')).toContain('Mode: reverse day 1, because T went above N − 1')
    expect(ko.split('\n')).toContain('모드: 리버스 1일째')
    for (const out of [noWhy, why, ko]) expect(out).not.toContain('?')
  })
})

describe('the reverse day line with a threshold of its own', () => {
  test('names the threshold when the plan\'s is not N − 1', () => {
    const out = text({ ...REVERSE, reverseAbove: '17.4' })
    expect(out).toContain('because T went above 17.4')
    expect(out).not.toContain('N − 1')
    expect(text({ ...REVERSE, reverseAbove: '17.4' }, 'ko')).toContain('17.4')
  })

  test('without it the line is the default one', () => {
    expect(text(REVERSE)).toContain('because T went above N − 1')
  })

  test('a price entry never names the threshold', () => {
    const out = text({ ...REVERSE, reverseReason: 'price', reverseAbove: '17.4' })
    expect(out).toContain('last close fell below')
    expect(out).not.toContain('17.4')
  })
})
