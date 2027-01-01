import { describe, expect, test } from 'bun:test'
import { t } from '../src/i18n'
import { renderIbBooksChanged, renderIbDayCancelled, renderIbWaiting, type IbAssumedDayLine } from '../src/ib'

const DAY: IbAssumedDayLine = {
  date: '2026-12-08', close: 310_200n, high: 318_000n, flag: null,
  rows: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 362_000n, shares: 100, outcome: 'filled', fillPrice: 362_000n, place: 'after-close', seen: null }],
}
const v = { name: 'Soxl', ticker: 'SOXL', date: '2026-12-09', ended: false }
const HEAD = {
  en: 'Soxl  SOXL — The orders sent today (2026-12-09) no longer match the books. They stay as sent, nothing is sent again; changes apply from the next trading morning. Check them at your broker.',
  ko: 'Soxl  SOXL — 오늘(2026-12-09) 보낸 주문이 더 이상 장부와 맞지 않습니다. 주문은 보낸 그대로 두고 다시 보내지 않습니다. 변경 사항은 다음 거래일 아침부터 반영됩니다. 증권사에서 주문을 확인하세요.',
}
const ENDED = {
  en: 'The cycle now looks finished: the orders sent today belong to a finished cycle.',
  ko: '이제 사이클이 끝난 것으로 보입니다: 오늘 보낸 주문은 끝난 사이클에 속합니다.',
}

describe('renderIbBooksChanged', () => {
  test('one line while the cycle goes on, a second when it looks finished', () => {
    for (const lang of ['en', 'ko'] as const) {
      expect(renderIbBooksChanged(v, lang)).toEqual([HEAD[lang]])
      expect(renderIbBooksChanged({ ...v, ended: true }, lang)).toEqual([`${HEAD[lang]}\n${ENDED[lang]}`])
    }
  })

  test('the assumed days follow as a waiting message words them', () => {
    const lines = renderIbBooksChanged({ ...v, ended: true, assumedDays: [DAY] }, 'en').join('\n').split('\n')
    const waiting = renderIbWaiting({ ...v, runId: 1, assumedSplits: [], assumedDays: [DAY] }, 'en').join('\n').split('\n')
    expect(lines.slice(2)).toEqual(waiting.slice(1))
    expect(lines.length).toBeGreaterThan(2)
  })
})

describe('renderIbDayCancelled', () => {
  test("the owner's pause: its own head and last line around the unreadable-orders line", () => {
    const view = { name: 'Soxl', ticker: 'SOXL', date: '2026-12-09', by: { cause: 'pause' }, orders: null } as const
    expect(renderIbDayCancelled(view, 'en').split('\n')).toEqual([
      '⚠️ Soxl  SOXL — You paused this run. Cancel at your broker the orders sent today (2026-12-09):',
      'The orders cannot be read back; cancel every open order of this run sent today.',
      'If one of them filled already, add the fill on the run\'s page.',
      'Nothing more is sent for this day, even if you resume the run today.',
    ])
    expect(renderIbDayCancelled(view, 'ko').split('\n')).toEqual([
      '⚠️ Soxl  SOXL — 이 런을 일시정지했습니다. 오늘(2026-12-09) 보낸 주문을 증권사에서 취소하세요:',
      '주문 내용을 다시 읽을 수 없습니다. 이 런이 오늘 보낸 미체결 주문을 모두 취소하세요.',
      '이미 체결된 주문이 있으면 런 페이지에서 체결을 추가하세요.',
      '오늘 런을 다시 시작해도 이 날에는 더 이상 주문을 보내지 않습니다.',
    ])
  })

  test('a split: the fill made already is to be added, then the next orders are promised', () => {
    const view = { name: 'Soxl', ticker: 'SOXL', date: '2026-12-09', by: { cause: 'split', splitOn: '2026-12-09' }, orders: null } as const
    expect(renderIbDayCancelled(view, 'en').split('\n').slice(2)).toEqual([
      'If one of them filled already, add the fill on the run\'s page.',
      'Nothing more is sent for this day. The next orders come on the next trading morning.',
    ])
    expect(renderIbDayCancelled(view, 'ko').split('\n').slice(2)).toEqual([
      '이미 체결된 주문이 있으면 런 페이지에서 체결을 추가하세요.',
      '이 날에는 더 이상 주문을 보내지 않습니다. 다음 주문은 다음 거래일 아침에 나갑니다.',
    ])
  })

  test('a price that moved like a split: the run waits for an answer, so no next orders are promised', () => {
    const view = { name: 'Soxl', ticker: 'SOXL', date: '2026-12-09', by: { cause: 'jump' }, orders: null } as const
    for (const lang of ['en', 'ko'] as const) {
      expect(renderIbDayCancelled(view, lang).split('\n').slice(2)).toEqual([t('ib-day-cancelled-filled', lang), t('ib-split-answer', lang)])
    }
    expect(t('ib-day-cancelled-filled', 'en')).toBe('If one of them filled already, add the fill on the run\'s page.')
  })
})
