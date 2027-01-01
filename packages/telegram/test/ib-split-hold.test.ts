import { describe, test, expect } from 'bun:test'
import { renderIbSplitHold } from '../src/ib'
import { t } from '../src/i18n'
import { orderLine } from '../src/ib-words'

const ANSWER = 'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.'
const HEAD_EN = '⚠️ Soxl  SOXL — prices moved like a stock split, and the provider reports none. The run is paused.'
const NOBARS_HEAD_EN = '⚠️ Soxl  SOXL — a stock split may have happened. The run is paused.'
const PREMARKET_HEAD_EN = "⚠️ Soxl  SOXL — today's price moved like a stock split from the last close, and the provider reports none. The run is paused."

describe('renderIbSplitHold', () => {
  const view = { runId: 200001, name: 'Soxl', ticker: 'SOXL', prevDate: '2026-12-04', prevClose: 100_000n, lastDate: '2026-12-07', lastClose: 50_000n }

  test('names the two closes, says the provider reports no split and the run is paused, and names the three answers', () => {
    expect(renderIbSplitHold(view, 'en').split('\n')).toEqual([
      '⚠️ Soxl  SOXL — prices moved like a stock split, and the provider reports none. The run is paused.',
      'The last two closes: 2026-12-04 $10.00, 2026-12-07 $5.00.',
      'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.',
    ])
    const ko = renderIbSplitHold(view, 'ko').split('\n')
    expect(ko[0]).toBe('⚠️ Soxl  SOXL — 가격이 주식 분할처럼 움직였지만 가격 제공처는 분할을 보고하지 않았습니다. 런을 일시정지했습니다.')
    expect(ko[2]).toBe('오늘 주문은 없습니다. 웹 앱의 런 페이지에서 답하기 전까지 런은 일시정지 상태입니다: 분할 비율 입력, 수량과 가격 수정, 분할 아님.')
  })

  const NOBARS_HEAD_KO = '⚠️ Soxl  SOXL — 주식 분할이 있었을 수 있습니다. 런을 일시정지했습니다.'

  test('without the two closes the head does not say that prices moved; a missing value leaves its line out, never a "?"', () => {
    const noCloses = { ...view, prevClose: null, lastClose: null }
    expect(renderIbSplitHold(noCloses, 'en').split('\n')).toEqual([
      NOBARS_HEAD_EN,
      'No bars were found for the last two trading days (2026-12-04, 2026-12-07).',
      'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.',
    ])
    expect(renderIbSplitHold(noCloses, 'ko').split('\n').slice(0, 2)).toEqual([NOBARS_HEAD_KO, '최근 두 거래일(2026-12-04, 2026-12-07)의 시세를 찾지 못했습니다.'])
    // one close alone is not a pair either
    for (const one of [{ ...view, prevClose: null }, { ...view, lastClose: null }]) {
      expect(renderIbSplitHold(one, 'en').split('\n')[0]).toBe(NOBARS_HEAD_EN)
      expect(renderIbSplitHold(one, 'ko').split('\n')[0]).toBe(NOBARS_HEAD_KO)
    }
    const noDates = { ...view, prevDate: null, prevClose: null, lastDate: null, lastClose: null }
    expect(renderIbSplitHold(noDates, 'en').split('\n').slice(0, 2)).toEqual([NOBARS_HEAD_EN, 'No bars were found for the last two trading days.'])
    expect(renderIbSplitHold(noDates, 'ko').split('\n')[0]).toBe(NOBARS_HEAD_KO)

    // a value missing from a hold leaves its line out; no line reads "?"
    expect(renderIbSplitHold({ ...view, trigger: 'premarket', prevClose: null }, 'en').split('\n')).toEqual([PREMARKET_HEAD_EN, ANSWER])
    // both closes known, a day missing: no closes line, and no claim that no bars were found
    expect(renderIbSplitHold({ ...view, prevDate: null }, 'en').split('\n')).toEqual([HEAD_EN, ANSWER])
    expect(renderIbSplitHold({ ...view, lastDate: null, lastClose: null }, 'en').split('\n')).toEqual([NOBARS_HEAD_EN, 'No bars were found for the last two trading days.', ANSWER])
    for (const v of [{ ...view, trigger: 'premarket' as const, lastDate: null }, { ...view, prevDate: null }, { ...view, lastDate: null, lastClose: null }]) {
      for (const lang of ['en', 'ko'] as const) expect(renderIbSplitHold(v, lang)).not.toContain('?')
    }
    expect(renderIbSplitHold({ ...view, prevDate: null }, 'en')).not.toContain('No bars')
    expect(renderIbSplitHold({ ...view, prevDate: null }, 'ko')).not.toContain('시세를 찾지 못했습니다')
  })
})

describe('renderIbSplitHold with the pre-market trigger', () => {
  const view = { runId: 200001, name: 'Soxl', ticker: 'SOXL', prevDate: '2026-12-07', prevClose: 1_000_000n, lastDate: '2026-12-08', lastClose: 505_000n, trigger: 'premarket' as const }

  test('names the last close, the pre-market price and the three answers, in English and Korean', () => {
    expect(renderIbSplitHold(view, 'en').split('\n')).toEqual([
      '⚠️ Soxl  SOXL — today\'s price moved like a stock split from the last close, and the provider reports none. The run is paused.',
      'Last close 2026-12-07 $100.00, today\'s price 2026-12-08 $50.50.',
      'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.',
    ])
    expect(renderIbSplitHold(view, 'ko').split('\n').slice(0, 2)).toEqual([
      '⚠️ Soxl  SOXL — 오늘 가격이 직전 종가에서 주식 분할처럼 움직였지만 가격 제공처는 분할을 보고하지 않았습니다. 런을 일시정지했습니다.',
      '직전 종가 2026-12-07 $100.00, 오늘 가격 2026-12-08 $50.50.',
    ])
  })

  const ORDERS = [{ side: 'sell' as const, type: 'limit' as const, price: 1_150_000n, shares: 8, kind: 'take-profit' as const, remarks: [] }]

  test('with orders out it says to cancel them, lists them and says to add a fill made already, between the prices and the answers; null or absent adds nothing', () => {
    const sent = { time: '04:30', orders: ORDERS }
    const lines = renderIbSplitHold({ ...view, sent }, 'en').split('\n')
    expect(lines).toHaveLength(7)
    expect(lines[2]).toBe('The orders sent today at 04:30 New York were computed on the old share count: cancel them at your broker.')
    expect(lines[3]).toBe('Cancel these orders at your broker:')
    expect(lines[4]).toBe(orderLine(ORDERS[0]!, 'en'))
    expect(lines[5]).toBe('If one of them filled already, add the fill on the run\'s page.')
    expect(lines[6]).toStartWith('No orders today.')
    const ko = renderIbSplitHold({ ...view, sent }, 'ko').split('\n')
    expect(ko.slice(2, 6)).toEqual([
      '오늘 뉴욕 시간 04:30에 보낸 주문은 이전 보유 수량으로 계산되었습니다. 증권사에서 취소하세요.', '증권사에서 다음 주문을 취소하세요:', orderLine(ORDERS[0]!, 'ko'),
      '이미 체결된 주문이 있으면 런 페이지에서 체결을 추가하세요.',
    ])
    expect(renderIbSplitHold({ ...view, sent: null }, 'en')).toBe(renderIbSplitHold(view, 'en'))
  })

  test('the closes trigger lists them too, and orders that cannot be read say to cancel every open one', () => {
    const closes = { ...view, trigger: 'closes' as const }
    expect(renderIbSplitHold({ ...closes, sent: { time: '04:30', orders: ORDERS } }, 'en').split('\n')).toContain(orderLine(ORDERS[0]!, 'en'))
    for (const trigger of ['closes', 'premarket'] as const) {
      const lines = renderIbSplitHold({ ...view, trigger, sent: { time: '04:30', orders: null } }, 'en').split('\n')
      expect(lines.slice(-3, -1)).toEqual(['The orders cannot be read back; cancel every open order of this run sent today.', t('ib-day-cancelled-filled', 'en')])
      expect(lines).not.toContain('Cancel these orders at your broker:')
    }
  })

  test('with no orders out, under either trigger, nothing is said about a fill', () => {
    for (const trigger of ['closes', 'premarket'] as const) {
      for (const lang of ['en', 'ko'] as const) {
        for (const sent of [null, undefined]) expect(renderIbSplitHold({ ...view, trigger, sent }, lang)).not.toContain(t('ib-day-cancelled-filled', lang))
      }
    }
  })
})
