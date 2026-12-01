import { describe, test, expect } from 'bun:test'
import { CATALOG } from '../src/i18n'
import {
  renderIbOrders, renderIbOrdersBlock, renderIbSkipped, renderIbStatus, type IbOrderLine, type IbOrdersView,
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
  warnings: [], assumedSplits: [], assumedDays: [],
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

describe('renderIbOrders: assumed splits', () => {
  type Assumed = IbOrdersView['assumedSplits'][number]
  const SPLIT: Assumed = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 4, avgBefore: 1_217_200n, shares: 8, avg: 608_600n }
  const FLAT: Assumed = { ...SPLIT, sharesBefore: 0, avgBefore: null, shares: 0, avg: null }
  const lines = (assumedSplits: Assumed[], lang: 'en' | 'ko' = 'en') => text({ ...FIRST_HALF, assumedSplits }, lang).split('\n')

  test('a provider\'s split is explained right after the head line, then how to answer', () => {
    const en = lines([SPLIT])
    expect(en[0]).toContain('Soxl  SOXL')
    expect(en[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 8 shares at $60.86, was 4 at $121.72.')
    expect(en[2]).toBe('Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.')
    expect(en[3]).toBe('Mode: first half')
    const ko = lines([SPLIT], 'ko')
    expect(ko[1]).toBe('가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다: 8주, 평단가 $60.86 (이전 4주, $121.72).')
    expect(ko[2]).toBe('버튼으로 답하거나 런 페이지에서 답하세요: 가정대로 분할, 수량과 가격 수정, 분할 아님.')
  })

  test('a run that holds no shares gets the flat line', () => {
    expect(lines([FLAT])[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer; the run holds no shares.')
    expect(lines([FLAT], 'ko')[1]).toBe('가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다.')
    expect(lines([{ ...SPLIT, ratioNum: 1, ratioDen: 20, shares: 0, avg: null }])[1]).toContain('1-for-20 split on 2026-12-08. Assumed until you answer; the run holds no shares.')
  })

  test('a split entered by hand starts differently, with shares and without', () => {
    const owner: Assumed = { ...SPLIT, source: 'owner' }
    expect(lines([owner])[1]).toBe('A 2-for-1 split on 2026-12-08 was entered by hand. Assumed until you answer: 8 shares at $60.86, was 4 at $121.72.')
    expect(lines([owner], 'ko')[1]).toBe('2026-12-08의 2대 1 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다: 8주, 평단가 $60.86 (이전 4주, $121.72).')
    const flat: Assumed = { ...FLAT, source: 'owner' }
    expect(lines([flat])[1]).toBe('A 2-for-1 split on 2026-12-08 was entered by hand. Assumed until you answer; the run holds no shares.')
    expect(lines([flat], 'ko')[1]).toBe('2026-12-08의 2대 1 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다.')
    expect(lines([flat])[2]).toContain('Answer with the button')
  })

  test('several assumed splits get a line each and the answer line once', () => {
    const later: Assumed = { effectiveOn: '2026-12-09', ratioNum: 3, ratioDen: 2, source: 'owner', sharesBefore: 8, avgBefore: 608_600n, shares: 12, avg: 405_700n }
    const out = lines([SPLIT, later])
    expect(out[1]).toContain('2-for-1 split on 2026-12-08')
    expect(out[2]).toBe('A 3-for-2 split on 2026-12-09 was entered by hand. Assumed until you answer: 12 shares at $40.57, was 8 at $60.86.')
    expect(out[3]).toContain('Answer with the button')
    expect(out[4]).toBe('Mode: first half')
    expect(out.filter((l) => l.includes('Answer with the button'))).toHaveLength(1)
  })

  test('without an assumed split nothing is added', () => {
    const out = lines([])
    expect(out[1]).toBe('Mode: first half')
    expect(out.join('\n')).not.toContain('Assumed')
    expect(out.join('\n')).not.toContain('Answer with the button')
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
      'Soxl  SOXL — No orders today (2026-12-08): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle.',
    )
    expect(renderIbSkipped({ ...v, reason: 'unsettled' }, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 없습니다: 사이클이 끝난 것으로 보이지만 그 전에 체결 여부를 가정하고 있는 날이나 가정한 분할이 아직 확정되지 않았습니다. 런 페이지에서 확정하면 다음 사이클이 시작됩니다.',
    )
  })
  test('a pending split has its own line in both languages', () => {
    expect(renderIbSkipped({ ...v, reason: 'split-pending' }, 'en')).toBe(
      'Soxl  SOXL — No orders today (2026-12-08): the provider reports a split, but the price history could not be refreshed. The day counts as a skipped day.',
    )
    expect(renderIbSkipped({ ...v, reason: 'split-pending' }, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 없습니다: 가격 제공처가 분할을 보고했지만 저장된 가격을 새로 받지 못했습니다. 이 날은 건너뛴 날로 처리합니다.',
    )
  })
  test('an expected split has its own line in both languages, with the ratio as the calendar lists it', () => {
    const expected = { effectiveOn: '2026-12-07', numerator: 3, denominator: 2, ratioText: '3 : 2' }
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'en')).toBe(
      'Soxl (SOXL): the split calendar lists 3-for-2 for 2026-12-07 and the price provider has not reported it. No orders were sent. They go out by themselves once the provider reports the split. Meanwhile, on the run\'s page you can enter the split, fix shares and price, or dismiss the calendar entry if it is wrong, and then send the orders again.',
    )
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'ko')).toBe(
      'Soxl (SOXL): 분할 캘린더에 2026-12-07에 3대 2 분할이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다. 주문을 보내지 않았습니다. 가격 제공처가 분할을 보고하면 주문이 자동으로 나갑니다. 그동안 런 페이지에서 분할 비율을 입력하거나, 수량과 가격을 수정하거나, 캘린더 항목이 잘못되었다면 항목을 무시한 뒤 주문을 다시 보낼 수 있습니다.',
    )
  })
  test('an expected split whose ratio could not be read is worded with the calendar\'s own text', () => {
    const expected = { effectiveOn: '2026-12-07', numerator: null, denominator: null, ratioText: 'two for one' }
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'en')).toContain('lists a split ("two for one") for 2026-12-07 and')
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'ko')).toContain('2026-12-07에 "two for one" 분할이 올라 있지만')
  })
  test('an expected split without the entry is a mistake of the caller', () => {
    expect(() => renderIbSkipped({ ...v, reason: 'split-expected' }, 'en')).toThrow()
  })
})

describe('renderIbStatus', () => {
  const v = { runId: 200001, ticker: 'SOXL', shares: 8, cashCents: 513_120, kind: 'first-half', reverseDay: 0, t: '1.000', assumedDays: 0, waitingCount: 0 }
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
  test('days to settle add a last line; none adds nothing', () => {
    const lines = (assumedDays: number, lang: 'en' | 'ko' = 'en', over: object = {}) => renderIbStatus({ ...v, ...over, assumedDays }, lang).split('\n')
    expect(lines(0)).toEqual(['IB run #200001 SOXL', 'Shares: 8  Cash: $5131.20', 'Today: first half  T: 1.000'])
    expect(lines(1).slice(2)).toEqual(['Today: first half  T: 1.000', '1 day to settle on the run page.'])
    expect(lines(3).slice(2)).toEqual(['Today: first half  T: 1.000', '3 days to settle on the run page.'])
    expect(lines(1, 'ko').at(-1)).toBe('런 페이지에서 확정할 날이 1일 있습니다.')
    expect(lines(3, 'ko').at(-1)).toBe('런 페이지에서 확정할 날이 3일 있습니다.')
    expect(lines(2, 'en', { kind: null, t: null }).slice(2)).toEqual(['No orders were logged today.', '2 days to settle on the run page.'])
  })
  test('waiting screenshot fills add a line after the days to settle; none adds nothing', () => {
    const lines = (waitingCount: number, lang: 'en' | 'ko' = 'en', over: object = {}) => renderIbStatus({ ...v, ...over, waitingCount }, lang).split('\n')
    expect(lines(0)).toHaveLength(3)
    expect(lines(1).slice(2)).toEqual(['Today: first half  T: 1.000', '1 screenshot fill waits on the run page.'])
    expect(lines(4).slice(2)).toEqual(['Today: first half  T: 1.000', '4 screenshot fills wait on the run page.'])
    expect(lines(4, 'en', { assumedDays: 2 }).slice(3)).toEqual(['2 days to settle on the run page.', '4 screenshot fills wait on the run page.'])
    expect(lines(1, 'ko').at(-1)).toBe('스크린샷 체결 1건이 런 페이지에서 확인을 기다립니다.')
    expect(lines(4, 'ko').at(-1)).toBe('스크린샷 체결 4건이 런 페이지에서 확인을 기다립니다.')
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
