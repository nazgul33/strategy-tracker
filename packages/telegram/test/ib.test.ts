import { describe, test, expect } from 'bun:test'
import { CATALOG } from '../src/i18n'
import {
  renderIbOrders, renderIbOrdersBlock, renderIbSkipped, renderIbSplitHold, renderIbStatus, type IbOrderLine, type IbOrdersView,
} from '../src/ib'

const order = (side: 'buy' | 'sell', type: IbOrderLine['type'], kind: string, price: bigint | null, shares: number, remarks: string[] = []): IbOrderLine =>
  ({ side, type, kind, price, shares, remarks })

const FIRST_HALF: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', provisional: false, cycleSeq: 2,
  kind: 'first-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '1.000', splits: 20, starPpm: 180_000, starPrice: 718_100n,
  ref: { price: 600_000n, source: 'premarket' }, lastClose: 598_000n,
  shares: 8, avg: 608_600n, cashCents: 513_120,
  orders: [
    order('buy', 'loc', 'main', 718_000n, 3),
    order('buy', 'loc', 'average', 608_600n, 5),
    order('buy', 'loc', 'ladder', 555_500n, 1),
    order('buy', 'loc', 'ladder', 500_000n, 1),
    order('buy', 'loc', 'ladder', 454_500n, 1),
    order('sell', 'loc', 'quarter', 718_100n, 2),
    order('sell', 'limit', 'take-profit', 730_400n, 6),
  ],
  warnings: [],
}

const REVERSE: IbOrdersView = {
  ...FIRST_HALF, kind: 'reverse', reverseDay: 1, reverseEnteredOn: '2026-12-08', reverseReason: 't', starPpm: null, starPrice: 640_000n,
  orders: [order('sell', 'moc', 'reverse-sell', null, 2), order('buy', 'loc', 'reverse-buy', 640_000n, 1)],
}

const text = (v: IbOrdersView, lang: 'en' | 'ko' = 'en') => renderIbOrders(v, lang).join('\n')
const numbers = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).sort()

describe('renderIbOrders', () => {
  test('a first-half day shows every order, T, star percent and price, the reference price and its source', () => {
    const out = text(FIRST_HALF)
    expect(renderIbOrders(FIRST_HALF, 'en')).toHaveLength(1)
    expect(out).toContain('Soxl  SOXL')
    expect(out).toContain('2026-12-08')
    expect(out).toContain('cycle 2')
    for (const price of ['$71.80', '$60.86', '$55.55', '$50.00', '$45.45', '$71.81', '$73.04']) expect(out).toContain(price)
    expect(out.split('\n').filter((l) => /^(Buy|Sell) /.test(l))).toEqual([
      'Buy 3 sh @ $71.80 (LOC, main row)',
      'Buy 5 sh @ $60.86 (LOC, average row)',
      'Buy 1 sh @ $55.55 (LOC, ladder row)',
      'Buy 1 sh @ $50.00 (LOC, ladder row)',
      'Buy 1 sh @ $45.45 (LOC, ladder row)',
      'Sell 2 sh @ $71.81 (LOC, quarter sell)',
      'Sell 6 sh @ $73.04 (limit, take-profit)',
    ])
    expect(out).toContain('1.000')
    expect(out).toContain('18%')
    expect(out).toContain('$71.81')
    expect(out).toContain('Reference price: $60.00 (pre-market price')
    expect(out).toContain('Cash: $5131.20')
    expect(out).toContain('Shares: 8')
    expect(out).toContain('$60.86')
    expect(out).not.toContain('Provisional')
  })

  test('a reference price that fell back to the last close says so', () => {
    const out = text({ ...FIRST_HALF, ref: { price: 598_000n, source: 'last-close' }, warnings: ['ref-fallback'] })
    expect(out).toContain('Reference price: $59.80 (the last close')
    expect(out).not.toContain('pre-market price)')
    expect(out).toContain('No pre-market price was available')
  })

  test('a reverse day shows the market-on-close sell without a price, the day, the reason and the five-day star price', () => {
    const out = text(REVERSE)
    expect(out).toContain('Sell 2 sh at market on close (MOC, reverse sell)')
    expect(out).toContain('Buy 1 sh @ $64.00 (LOC, reverse buy)')
    expect(out).toContain('reverse day 1')
    expect(out).toContain('since 2026-12-08')
    expect(out).toContain('Five-day star price: $64.00')
    expect(out).not.toContain('Star ')
  })

  test('a reverse day entered on cash says so', () => {
    expect(text({ ...REVERSE, reverseReason: 'cash' })).toContain('cash')
  })

  test('first buy and second half are named; a run with no shares has no average', () => {
    const first = text({ ...FIRST_HALF, kind: 'first-buy', shares: 0, avg: null, cashCents: 200_000, starPpm: null, starPrice: null, t: '0.000', orders: [order('buy', 'loc', 'main', 1_111_000n, 3)] })
    expect(first).toContain('first buy')
    expect(first).toContain('No shares held')
    expect(first).not.toContain('Star')
    expect(text({ ...FIRST_HALF, kind: 'second-half' })).toContain('second half')
  })

  test('provisional adds its line', () => {
    expect(text({ ...FIRST_HALF, provisional: true })).toContain('The 04:30 job makes the orders final.')
  })

  test('every remark and every warning is worded', () => {
    const remarks = ['above-range', 'below-range', 'forced-minimum', 'big-number']
    const warnings = ['forced-minimum', 'no-cash', 'ref-fallback', 'missing-close', 'short-closes']
    const out = text({ ...FIRST_HALF, orders: [order('buy', 'loc', 'main', 718_000n, 3, remarks)], warnings })
    expect(out).toContain('above order price acceptance range')
    expect(out).toContain('below order price acceptance range')
    expect(out).toContain('forced minimum of one share')
    expect(out).toContain('big number')
    for (const w of warnings) {
      expect(CATALOG[`ib-warn-${w}`]).toBeDefined()
      expect(out).toContain(CATALOG[`ib-warn-${w}`]!.en)
    }
    for (const r of remarks) expect(CATALOG[`ib-remark-${r}`]).toBeDefined()
  })

  test('a row merged at the big number keeps the reverse-buy kind', () => {
    expect(text({ ...REVERSE, orders: [order('buy', 'loc', 'reverse-buy', 640_000n, 4, ['big-number'])] })).toContain('Buy 4 sh @ $64.00 (LOC, reverse buy) — big number')
  })

  test('no orders at all says so', () => {
    expect(text({ ...FIRST_HALF, orders: [], warnings: ['no-cash'] })).toContain('No orders today')
  })

  test('a 32-row view comes back in chunks of at most 4000 characters with every row', () => {
    const rows = Array.from({ length: 32 }, (_, i) => order('buy', 'loc', 'ladder', BigInt(500_000 - i * 1000), 1))
    const chunks = renderIbOrders({ ...FIRST_HALF, orders: rows }, 'en')
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(4000)
    expect(chunks.join('\n').split('\n').filter((l) => l.startsWith('Buy '))).toHaveLength(32)
    const many = Array.from({ length: 200 }, (_, i) => order('buy', 'loc', 'ladder', BigInt(900_000 - i * 1000), 1, ['above-range', 'big-number']))
    const long = renderIbOrders({ ...FIRST_HALF, orders: many }, 'en')
    expect(long.length).toBeGreaterThan(1)
    for (const c of long) expect(c.length).toBeLessThanOrEqual(4000)
    expect(long.join('\n').split('\n').filter((l) => l.startsWith('Buy '))).toHaveLength(200)
  })

  test('ko differs from en and carries the same numbers', () => {
    for (const v of [FIRST_HALF, REVERSE, { ...FIRST_HALF, provisional: true, warnings: ['no-cash' as const] }]) {
      const en = text(v, 'en')
      const ko = text(v, 'ko')
      expect(ko).not.toBe(en)
      const keep = (s: string) => (s.match(/\$\d+(?:\.\d+)?|\d+(?:\.\d+)?%/g) ?? []).sort()
      expect(keep(ko)).toEqual(keep(en))
      expect(numbers(ko)).toEqual(numbers(en))
      expect(ko).toContain('SOXL')
    }
  })
})

describe('star percent', () => {
  const pct = (starPpm: number) => text({ ...FIRST_HALF, starPpm }).match(/(-?\d+(?:\.\d+)?)%/)![0]
  test('integer maths, at most two decimals, trailing zeros trimmed, sign kept', () => {
    expect(pct(180_000)).toBe('18%')
    expect(pct(-96_075)).toBe('-9.61%')
    expect(pct(123_400)).toBe('12.34%')
    expect(pct(125_000)).toBe('12.5%')
    expect(pct(0)).toBe('0%')
    expect(pct(-30)).toBe('0%')
  })
})

describe('renderIbSplitHold', () => {
  const view = { runId: 200001, name: 'Soxl', ticker: 'SOXL', prevDate: '2026-12-04', prevClose: 100_000n, lastDate: '2026-12-07', lastClose: 50_000n }

  test('names the two closes, says the run is paused and where to answer', () => {
    const out = renderIbSplitHold(view, 'en')
    expect(out).toContain('Soxl  SOXL')
    expect(out).toContain('2026-12-04')
    expect(out).toContain('$10.00')
    expect(out).toContain('2026-12-07')
    expect(out).toContain('$5.00')
    expect(out).toContain('paused')
    expect(out).toContain("run's page")
  })

  test('without closes it says no bars were found for the two trading days', () => {
    const out = renderIbSplitHold({ ...view, prevClose: null, lastClose: null }, 'en')
    expect(out).toContain('No bars were found')
    expect(out).toContain('2026-12-04')
    expect(out).toContain('2026-12-07')
    expect(out).not.toContain('$')
    expect(out).toContain('paused')
  })

  test('without dates either, and in ko', () => {
    expect(renderIbSplitHold({ ...view, prevDate: null, prevClose: null, lastDate: null, lastClose: null }, 'en')).toContain('No bars were found')
    const ko = renderIbSplitHold(view, 'ko')
    expect(ko).not.toBe(renderIbSplitHold(view, 'en'))
    expect(ko).toContain('$10.00')
    expect(ko).toContain('$5.00')
  })
})

describe('renderIbSkipped', () => {
  const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }
  test('says there are no orders today and why', () => {
    const out = renderIbSkipped(v, 'en')
    expect(out).toContain('Soxl  SOXL')
    expect(out).toContain('No orders')
    expect(out).toContain('2026-12-08')
    expect(out).toContain('last close')
    expect(renderIbSkipped({ ...v, reason: 'no-funds' }, 'en')).toContain('cash')
    expect(renderIbSkipped(v, 'ko')).not.toBe(out)
  })
  test('an unsettled cycle has its own line in both languages', () => {
    expect(renderIbSkipped({ ...v, reason: 'unsettled' }, 'en')).toBe(
      'Soxl  SOXL — No orders today (2026-12-08): the cycle looks finished, but a split is still assumed. Answer it on the run page to start the next cycle.',
    )
    expect(renderIbSkipped({ ...v, reason: 'unsettled' }, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 없습니다: 사이클이 끝난 것으로 보이지만 분할이 아직 가정 상태입니다. 런 페이지에서 답하면 다음 사이클이 시작됩니다.',
    )
  })
})

describe('renderIbStatus', () => {
  const v = { runId: 200001, ticker: 'SOXL', shares: 8, cashCents: 513_120, kind: 'first-half', reverseDay: 0, t: '1.000' }
  test('with a log: the run, the books, the day kind and T', () => {
    const out = renderIbStatus(v, 'en')
    expect(out).toContain('IB run #200001 SOXL')
    expect(out).toContain('Shares: 8')
    expect(out).toContain('$5131.20')
    expect(out).toContain('first half')
    expect(out).toContain('1.000')
  })
  test('a reverse day names its number; without a log it says so', () => {
    expect(renderIbStatus({ ...v, kind: 'reverse', reverseDay: 3 }, 'en')).toContain('reverse day 3')
    const none = renderIbStatus({ ...v, kind: null, t: null }, 'en')
    expect(none).toContain('No orders were logged today')
    expect(none).toContain('Shares: 8')
    expect(renderIbStatus(v, 'ko')).not.toBe(renderIbStatus(v, 'en'))
  })
})

describe('renderIbOrdersBlock', () => {
  const v = { runId: 200001, ticker: 'SOXL', date: '2026-12-08', orders: FIRST_HALF.orders }
  test('the run line, the date and one line per order', () => {
    const out = renderIbOrdersBlock(v, 'en')
    expect(out).toContain('IB run #200001 SOXL')
    expect(out).toContain('2026-12-08')
    expect(out.split('\n').filter((l) => /^(Buy|Sell) /.test(l))).toHaveLength(7)
    expect(out).toContain('Sell 6 sh @ $73.04 (limit, take-profit)')
  })
  test('no orders, and ko', () => {
    expect(renderIbOrdersBlock({ ...v, orders: [] }, 'en')).toContain('No orders')
    expect(renderIbOrdersBlock(v, 'ko')).not.toBe(renderIbOrdersBlock(v, 'en'))
  })
})
