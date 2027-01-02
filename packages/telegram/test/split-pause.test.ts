import { describe, expect, test } from 'bun:test'
import { t } from '../src/i18n'
import { renderTodayAnswer, splitPauseLine, type TodayAnswerView } from '../src/split-pause'

const split = (numerator: number | null, question: boolean) => ({ found: 'recorded', numerator, denominator: numerator === null ? null : 1, question })

describe('splitPauseLine', () => {
  test.each([
    [2, true, 'Paused: split 2 for 1, not answered', '일시정지: 2대 1 분할, 답하지 않음'],
    [null, true, 'Paused: a split, not answered', '일시정지: 주식 분할, 답하지 않음'],
    [2, false, 'Paused: split 2 for 1, check the count and resume', '일시정지: 2대 1 분할, 수량을 확인하고 재개하세요'],
    [null, false, 'Paused: a split, check the count and resume', '일시정지: 주식 분할, 수량을 확인하고 재개하세요'],
  ] as const)('ratio %s, question %s', (numerator, question, en, ko) => {
    expect(splitPauseLine(split(numerator, question), 'en')).toBe(en)
    expect(splitPauseLine(split(numerator, question), 'ko')).toBe(ko)
  })

  test('the words for "No split, I am sure" pressed on a run that counts the split', () => {
    expect(t('split-pause-already-counted', 'en', { shares: 60 })).toBe('The run already counts this split: 60 shares. Check the count and resume.')
    expect(t('split-pause-already-counted', 'ko', { shares: 60 })).toBe('이 런은 이미 이 분할을 반영합니다: 60주. 수량을 확인하고 재개하세요.')
  })

  test('the words for a second split that waits after "No split, I am sure"', () => {
    const p = { ticker: 'TQQQ', num: 2, den: 1, day: '2027-02-10' }
    expect(t('split-pause-one-more', 'en', p)).toBe('Your "no split" stands. One more split waits for your answer: TQQQ 2 for 1 on 2027-02-10. The run stays paused.')
    expect(t('split-pause-one-more', 'ko', p)).toBe('"분할 없음"은 그대로입니다. 답할 분할이 하나 더 있습니다: TQQQ 2대 1, 2027-02-10. 런은 일시정지 상태입니다.')
  })

  test('the words for the same orders sent again', () => {
    expect(t('today-same', 'en')).toBe('Nothing changed. Place again only what you cancelled.')
    expect(t('today-same', 'ko')).toBe('바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.')
  })
})

describe('renderTodayAnswer', () => {
  const none = (why: Extract<TodayAnswerView, { kind: 'none' }>['why']): TodayAnswerView => ({ kind: 'none', why })

  test.each([
    ['after-close', 'Too late for today\'s orders: the market has closed. The next orders come tomorrow morning.'],
    ['not-trading', 'The market is closed today. The next orders come on the next trading morning.'],
    ['before-morning', 'It is before the morning run: today\'s orders come with it.'],
    ['no-price', 'There is no price of today yet. The orders follow when there is one.'],
    ['no-close', 'There is no last close yet, so no orders go out now. Run the morning pipeline again once there is one.'],
    ['prices-pending', 'Answered. The orders follow when the prices of TQQQ are corrected.'],
    ['deleted-fills', 'You deleted fills to answer. Book them again. The next orders come tomorrow morning.'],
    ['own-pause', 'You paused this run today after its orders went out. The next orders come tomorrow morning.'],
    ['already-out', 'Today\'s orders have gone out or are on their way. If none arrive, see the run page.'],
    ['split-open', 'A split is open for this run, so no orders go out. Answer it or press Resume on the run page, or with the buttons of the pause message.'],
    ['ladder-stands', 'No new ladder goes out for this cycle. Orders you have for it stand: place again only what you cancelled. See what is left on the run page.'],
    ['blocked', 'No new orders go out now. See the run page.'],
    ['no-more-passes', 'There is no price of today, and the app has stopped trying for today. Place by hand what you still want today. The next orders come on the next trading morning.'],
    ['step-due', 'The next cycle step comes with the next morning message.'],
    ['failed', 'The run goes on, but today\'s orders could not be sent. See the run page.'],
    ['inactive', ''],
  ] as const)('%s', (why, en) => {
    expect(renderTodayAnswer(none(why), 'en', 'TQQQ')).toBe(en)
    const ko = renderTodayAnswer(none(why), 'ko', 'TQQQ')
    expect(ko === '').toBe(en === '')
    expect(ko).not.toMatch(/[{}]/)
  })

  test('sent: the same orders are said to be the same, a new list needs no words', () => {
    expect(renderTodayAnswer({ kind: 'sent', same: true }, 'en', 'TQQQ')).toBe('Nothing changed. Place again only what you cancelled.')
    expect(renderTodayAnswer({ kind: 'sent', same: false }, 'en', 'TQQQ')).toBe('')
  })

  const fill = (over: Partial<Extract<TodayAnswerView, { kind: 'fill' }>> = {}): TodayAnswerView => ({
    kind: 'fill', fills: [{ side: 'sell', shares: 30, price: 660_000n, waiting: false }],
    voided: [{ side: 'buy', type: 'loc', shares: 14, price: 612_000n, then: { shares: 28, price: 306_000n } }], numerator: 2, denominator: 1, ...over,
  })
  const start = 'You have a fill of today: SELL 30 @ 66.00. The books count it from tomorrow, so the app makes no new list today.'
  const end = ' Place by hand what you still want today. The next orders come tomorrow morning.'

  test('a fill of today: the voided orders as sent and in the new terms', () => {
    expect(renderTodayAnswer(fill(), 'en', 'TQQQ'))
      .toBe(`${start} Voided, at the old prices: BUY LOC 14 @ 61.20. The split is 2 for 1: BUY LOC 28 @ 30.60.${end}`)
  })

  test('without a ratio the split sentence is left out; with nothing voided, both', () => {
    expect(renderTodayAnswer(fill({ numerator: null, denominator: null }), 'en', 'TQQQ')).toBe(`${start} Voided, at the old prices: BUY LOC 14 @ 61.20.${end}`)
    expect(renderTodayAnswer(fill({ voided: [] }), 'en', 'TQQQ')).toBe(`${start}${end}`)
  })

  test('a waiting fill, a market order, and an order with less than one share left', () => {
    const text = renderTodayAnswer(fill({
      fills: [{ side: 'sell', shares: 30, price: 660_000n, waiting: true }],
      voided: [
        { side: 'sell', type: 'market', shares: 30, price: null, then: { shares: 60, price: null } },
        { side: 'buy', type: 'limit', shares: 1, price: 612_000n, then: null },
      ],
    }), 'en', 'TQQQ')
    expect(text).toContain('SELL 30 @ 66.00 (waiting in Pending)')
    expect(text).toContain('SELL market 30, BUY limit 1 @ 61.20. The split is 2 for 1: SELL market 60.')
  })

  test('a new figure names its order, also when the order before it has none', () => {
    const voided = [
      { side: 'buy' as const, type: 'limit' as const, shares: 1, price: 612_000n, then: null },
      { side: 'sell' as const, type: 'limit' as const, shares: 30, price: 660_000n, then: { shares: 3, price: 6_600_000n } },
    ]
    expect(renderTodayAnswer(fill({ voided, numerator: 1, denominator: 10 }), 'en', 'TQQQ')).toContain('The split is 1 for 10: SELL limit 3 @ 660.00.')
  })

  test('when no order has a share left, only the voided orders are listed', () => {
    const voided = [{ side: 'buy' as const, type: 'limit' as const, shares: 1, price: 612_000n, then: null }]
    expect(renderTodayAnswer(fill({ voided, numerator: 1, denominator: 10 }), 'en', 'TQQQ')).toBe(`${start} Voided, at the old prices: BUY limit 1 @ 61.20.${end}`)
  })

  test('in Korean with no placeholder left', () => {
    const text = renderTodayAnswer(fill(), 'ko', 'TQQQ')
    expect(text).toContain('매도 30 @ 66.00')
    expect(text).toContain('매수 LOC 14 @ 61.20')
    expect(text).not.toMatch(/[{}]/)
  })
})
