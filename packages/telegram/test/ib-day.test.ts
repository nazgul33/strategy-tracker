import { describe, expect, test } from 'bun:test'
import { renderIbBooksChanged, renderIbWaitingAfterCandles, type IbAssumedDayLine } from '../src/ib'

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
    const waiting = renderIbWaitingAfterCandles({ ...v, runId: 1, assumedSplits: [], assumedDays: [DAY] }, 'en').join('\n').split('\n')
    expect(lines.slice(2)).toEqual(waiting.slice(1))
    expect(lines.length).toBeGreaterThan(2)
  })
})
