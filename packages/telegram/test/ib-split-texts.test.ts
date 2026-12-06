import { describe, expect, test } from 'bun:test'
import { renderIbSkipped, renderIbSplitHold } from '../src/ib'

const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }

describe('renderIbSplitHold with the pre-market trigger', () => {
  const view = { runId: 200001, name: 'Soxl', ticker: 'SOXL', prevDate: '2026-12-07', prevClose: 1_000_000n, lastDate: '2026-12-08', lastClose: 505_000n, trigger: 'premarket' as const }

  test('names the last close, the pre-market price and the three answers, in English and Korean', () => {
    expect(renderIbSplitHold(view, 'en').split('\n')).toEqual([
      '⚠️ Soxl  SOXL — this morning\'s pre-market price moved like a stock split from the last close, and the provider reports none. The run is paused.',
      'Last close 2026-12-07 $100.00, pre-market price 2026-12-08 $50.50.',
      'No orders today. The run stays paused until you answer on the run\'s page in the web app: enter the split by hand, fix shares and price, or say there was no split.',
    ])
    expect(renderIbSplitHold(view, 'ko').split('\n').slice(0, 2)).toEqual([
      '⚠️ Soxl  SOXL — 오늘 프리마켓 가격이 직전 종가에서 주식 분할처럼 움직였지만 가격 제공처는 분할을 보고하지 않았습니다. 런을 일시정지했습니다.',
      '직전 종가 2026-12-07 $100.00, 프리마켓 가격 2026-12-08 $50.50.',
    ])
  })

  test('with orders sent today it says to cancel them, between the prices and the answers; null or absent adds nothing', () => {
    const lines = renderIbSplitHold({ ...view, sentAt: '04:30' }, 'en').split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[2]).toBe('The orders sent today at 04:30 New York were computed on the old share count: cancel them at your broker.')
    expect(lines[3]).toStartWith('No orders today.')
    expect(renderIbSplitHold({ ...view, sentAt: '04:30' }, 'ko').split('\n')[2]).toBe('오늘 뉴욕 시간 04:30에 보낸 주문은 이전 보유 수량으로 계산되었습니다. 증권사에서 취소하세요.')
    expect(renderIbSplitHold({ ...view, sentAt: null }, 'en')).toBe(renderIbSplitHold(view, 'en'))
  })

  test('the closes and missing triggers read as before', () => {
    const closes = { ...view, trigger: 'closes' as const }
    expect(renderIbSplitHold(closes, 'en').split('\n')[1]).toBe('The last two closes: 2026-12-07 $100.00, 2026-12-08 $50.50.')
    const { trigger: _t, ...none } = view
    expect(renderIbSplitHold(none, 'en')).toBe(renderIbSplitHold(closes, 'en'))
  })
})

describe('renderIbSkipped for the split blocks', () => {
  const merge = { kind: 'merge' as const, ownerOn: '2026-12-03', providerOn: '2026-12-04', num: 2, den: 1 }
  const books = { kind: 'books' as const, effectiveOn: '2026-12-03', num: 1, den: 10 }

  test('split-merge names both days and the ratio', () => {
    expect(renderIbSkipped({ ...v, reason: 'split-merge', split: merge }, 'en')).toBe(
      'Soxl  SOXL — No orders yet today (2026-12-08): the 2-for-1 split you entered for 2026-12-03 and the provider\'s of 2026-12-04 may be the same split, and both count now. Decide on the run\'s page; the orders go out within half an hour after you do.',
    )
    expect(renderIbSkipped({ ...v, reason: 'split-merge', split: merge }, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 2026-12-03자로 직접 입력한 2대 1 분할과 가격 제공처의 2026-12-04 분할이 같은 분할일 수 있는데 지금은 둘 다 반영됩니다. 런 페이지에서 정하세요. 정하면 30분 안에 주문이 나갑니다.',
    )
  })

  test('split-books names the split', () => {
    expect(renderIbSkipped({ ...v, reason: 'split-books', split: books }, 'en')).toBe(
      'Soxl  SOXL — No orders yet today (2026-12-08): the assumed 1-for-10 split of 2026-12-03 leaves the run\'s books below zero. Answer it on the run\'s page: fix shares and price, or no split; the orders go out within half an hour after you do.',
    )
    expect(renderIbSkipped({ ...v, reason: 'split-books', split: books }, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 2026-12-03의 1대 10 분할을 가정하면 장부가 0 아래로 내려갑니다. 런 페이지에서 답하세요: 수량과 가격 수정, 또는 분할 아님. 답하면 30분 안에 주문이 나갑니다.',
    )
  })

  test('a split reason without its split line throws', () => {
    expect(() => renderIbSkipped({ ...v, reason: 'split-merge' }, 'en')).toThrow()
    expect(() => renderIbSkipped({ ...v, reason: 'split-books' }, 'en')).toThrow()
    expect(() => renderIbSkipped({ ...v, reason: 'split-merge', split: books }, 'en')).toThrow()
    expect(() => renderIbSkipped({ ...v, reason: 'split-books', split: merge }, 'en')).toThrow()
  })
})
