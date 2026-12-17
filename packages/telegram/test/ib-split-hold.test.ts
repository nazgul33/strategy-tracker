import { describe, test, expect } from 'bun:test'
import { renderIbSplitHold } from '../src/ib'

const ANSWER = 'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.'
const HEAD_EN = '⚠️ Soxl  SOXL — prices moved like a stock split, and the provider reports none. The run is paused.'
const NOBARS_HEAD_EN = '⚠️ Soxl  SOXL — a stock split may have happened. The run is paused.'
const PREMARKET_HEAD_EN = "⚠️ Soxl  SOXL — this morning's pre-market price moved like a stock split from the last close, and the provider reports none. The run is paused."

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

  test('without the two closes the head does not say that prices moved', () => {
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
  })

  test('without closes it says no bars were found for the two trading days', () => {
    const out = renderIbSplitHold({ ...view, prevClose: null, lastClose: null }, 'en')
    expect(out).toContain('No bars were found')
    expect(out).toContain('2026-12-04')
    expect(out).toContain('2026-12-07')
    expect(out).not.toContain('$')
    expect(out).toContain('paused')
  })

  test('a value missing from a hold leaves its line out; no line reads "?"', () => {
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

  test('without dates either, and in ko', () => {
    expect(renderIbSplitHold({ ...view, prevDate: null, prevClose: null, lastDate: null, lastClose: null }, 'en')).toContain('No bars were found')
    const ko = renderIbSplitHold(view, 'ko')
    expect(ko).not.toBe(renderIbSplitHold(view, 'en'))
    expect(ko).toContain('$10.00')
    expect(ko).toContain('$5.00')
  })
})
