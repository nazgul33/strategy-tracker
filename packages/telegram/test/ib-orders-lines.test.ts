import { describe, test, expect } from 'bun:test'
import { renderIbOrders, renderIbOrdersBlock, type IbOrdersEarly, type IbOrdersView } from '../src/ib'
import { t } from '../src/i18n'

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 98, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 119_300n, shares: 24, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}
const SEEN = { price: 115_000n, at: '2026-12-08T15:00:00.000Z', session: 'regular' } as const
const ASSUMED: IbOrdersEarly = { why: 'assumed', shares: 74, ...SEEN }
const ASSUMED_EN =
  "Today's take-profit (74 @ $11.50) is already assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Place the take-profit below only if that order did not fill."
const BOOKED_EN = "Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell."
const bookedAll = (n: number) => `Today's take-profit already has booked take-profit fills for ${n} sh, all the shares that order was for. Do not place the take-profit below.`
const lines = (v: IbOrdersView, lang: 'en' | 'ko' = 'en') => renderIbOrders(v, lang).join('\n').split('\n')

describe('the optional lines of an orders message', () => {
  test('they come after the head line in this order, before the mode line', () => {
    const split = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 49, avgBefore: 674_000n, shares: 98, avg: 337_000n }
    const all: IbOrdersView = {
      ...VIEW, replacesSent: true, replacesProvisional: true, early: ASSUMED, assumedSplits: [split],
      splitMismatches: [
        { effectiveOn: '2026-12-03', ratioNum: 3, ratioDen: 2, recordedNum: 2, recordedDen: 1 },
        { effectiveOn: '2026-12-04', ratioNum: 1, ratioDen: 10, recordedNum: 1, recordedDen: 20 },
      ],
      assumedDays: [{ date: '2026-12-07', close: 310_200n, high: null, flag: 'no-close', rows: [] }],
    }
    const en = lines(all)
    expect(en[0]).toContain('Soxl  SOXL')
    expect(en.slice(1, 8)).toEqual([
      'These replace the orders sent earlier today.',
      'The earlier orders used the last close because no pre-market price was available; these use the pre-market price.',
      ASSUMED_EN,
      'The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 98 sh at $33.70, was 49 at $67.40.',
      'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.',
      'Your answer to the split of 2026-12-03 is 3-for-2; the recorded split is 2-for-1. Take the answer back on the run\'s page and answer again.',
      'Your answer to the split of 2026-12-04 is 1-for-10; the recorded split is 1-for-20. Take the answer back on the run\'s page and answer again.',
    ])
    expect(en[8]!.startsWith('2026-12-07: ')).toBe(true)
    expect(en[9]!.startsWith('These orders build on this.')).toBe(true)
    expect(en[10]).toBe('Mode: second half')

    const ko = lines(all, 'ko')
    expect(ko.slice(1, 3)).toEqual([
      '이 주문은 오늘 앞서 보낸 주문을 대체합니다.',
      '앞서 보낸 주문은 프리마켓 가격이 없어 직전 종가로 계산했고, 이 주문은 프리마켓 가격으로 계산했습니다.',
    ])
    expect(ko[6]).toBe('2026-12-03 분할에 대한 답은 3대 2인데 기록된 분할은 2대 1입니다. 런 페이지에서 답을 취소하고 다시 답하세요.')
    expect(ko[10]!.startsWith('모드: ')).toBe(true)
  })

  test('without its flag or entry a line is not there', () => {
    const plain = lines(VIEW)
    expect(plain[1]).toBe('Mode: second half')
    expect(lines({ ...VIEW, replacesSent: false, replacesProvisional: true, early: undefined, splitMismatches: [] })).toEqual(plain)
    for (const replacesProvisional of [undefined, false]) {
      expect(lines({ ...VIEW, replacesSent: true, replacesProvisional })).toEqual([plain[0]!, 'These replace the orders sent earlier today.', ...plain.slice(1)])
    }
  })

  test.each<[string, IbOrdersEarly, string, string[], Partial<IbOrdersView>]>([
    ['assumed', ASSUMED, ASSUMED_EN, ['74', '$11.50', '10:00', '정규장'], {}],
    ['booked, part of the order', { why: 'booked', shares: 10 },
      "Today's take-profit already has booked take-profit fills for 10 sh. Place the take-profit below only for the 14 sh that order did not sell.", ['10주', '14주'], {}],
    ['booked, all of the order', { why: 'booked', shares: 24 }, bookedAll(24), ['24주'], {}],
    ['booked, more than the order', { why: 'booked', shares: 30 }, bookedAll(30), ['30주'], {}],
    ['booked, no take-profit order', { why: 'booked', shares: 10 }, BOOKED_EN, [], { orders: [] }],
    ['booked, shares not given', { why: 'booked' }, BOOKED_EN, [t('ib-orders-early-booked', 'ko')], {}],
    ['misfit', { why: 'misfit', shares: 10, ...SEEN, price: 521_000n },
      "Today's take-profit price ($52.10) was reached in the half hour from 10:00 New York (regular session), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill.",
      ['$52.10', '10:00', '정규장'], {}],
  ])('the take-profit of the day, %s: one line right after the head', (_name, early, en, koParts, over) => {
    const view = { ...VIEW, ...over, early }
    expect(lines(view).slice(1, 3)).toEqual([en, 'Mode: second half'])
    const ko = lines(view, 'ko')[1]!
    expect(ko).not.toContain('{')
    for (const part of koParts) expect(ko).toContain(part)
  })

  test('renderIbOrdersBlock ends with the take-profit line', () => {
    const block = (early: IbOrdersEarly | undefined, lang: 'en' | 'ko') => renderIbOrdersBlock({ ...VIEW, early }, lang).split('\n')
    const plain = ['IB run #200001 SOXL', 'Orders for 2026-12-08:', 'Sell 24 sh @ $11.93 (limit, take-profit)']
    expect(block(undefined, 'en')).toEqual(plain)
    expect(block(ASSUMED, 'en')).toEqual([...plain, ASSUMED_EN])
    const ko = block(ASSUMED, 'ko').at(-1)!
    expect(ko).toContain('74주 @ $11.50')
    expect(ko).toContain('10:00')
    expect(ko).not.toContain('{')
    for (const lang of ['en', 'ko'] as const) expect(block({ why: 'booked' }, lang).at(-1)).toBe(t('ib-orders-early-booked', lang))
  })
})

test('a price of the regular session has its own reference line', () => {
  const v: IbOrdersView = { ...VIEW, ref: { price: 311_000n, source: 'regular' } }
  expect(lines(v)).toContain('Reference price: $31.10 (price of the regular session)')
  expect(lines(v, 'ko')).toContain(t('ib-ref-regular', 'ko', { price: '$31.10' }))
})
