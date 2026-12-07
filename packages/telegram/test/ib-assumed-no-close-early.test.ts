import { describe, test, expect } from 'bun:test'
import { CATALOG } from '../src/i18n'
import { renderIbOrders, type IbAssumedDayLine, type IbOrdersView } from '../src/ib'

type Lang = 'en' | 'ko'

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-10', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 112, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 331_000n, shares: 3, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}

// 10:00 New York on 2026-12-09 is 15:00 UTC (EST).
const EARLY = { shares: 75, price: 362_000n, at: '2026-12-09T15:00:00.000Z', session: 'regular' } as const
const noClose = (early?: IbAssumedDayLine['early']): IbAssumedDayLine => ({
  date: '2026-12-09', close: null, high: null, flag: 'no-close', rows: [], ...(early === undefined ? {} : { early }),
})
const flagLine = (day: IbAssumedDayLine, lang: Lang = 'en'): string =>
  renderIbOrders({ ...VIEW, assumedDays: [day] }, lang).join('\n').split('\n').find((l) => l.startsWith('2026-12-09:'))!

describe('a no-close day whose early take-profit counts', () => {
  test('the flag line says only the take-profit is assumed, with its candle and session', () => {
    expect(flagLine(noClose(EARLY))).toBe(
      '2026-12-09: no close is stored for that day. Only its take-profit (75 @ $36.20) is assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Book that day\'s fills on the run page.',
    )
    const ko = flagLine(noClose(EARLY), 'ko')
    expect(ko).toBe(
      '2026-12-09: 그날의 종가가 저장되어 있지 않습니다. 익절(75주 @ $36.20)만 체결된 것으로 가정합니다: 10:00(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (정규장). 런 페이지에서 그날의 체결을 기록하세요.',
    )
    expect(ko).not.toContain('{')
  })

  test('without the early sale the flag line is the plain one', () => {
    expect(flagLine(noClose())).toBe('2026-12-09: no close is stored for that day. Nothing is assumed; book that day\'s fills on the run page.')
  })

  test('the early text is in both languages', () => {
    expect(CATALOG['ib-assumed-flag-no-close-early']?.en).toBeTruthy()
    expect(CATALOG['ib-assumed-flag-no-close-early']?.ko).toBeTruthy()
  })
})
