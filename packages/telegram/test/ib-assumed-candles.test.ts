import { describe, test, expect } from 'bun:test'
import { CATALOG, type MsgKey } from '../src/i18n'
import { renderIbOrders, type IbAssumedDayLine, type IbOrdersView } from '../src/ib'
import { catalogEntry } from './catalog-entry'

type Row = IbAssumedDayLine['rows'][number]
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

const takeProfit = (over: Partial<Row>): Row => ({
  side: 'sell', type: 'limit', kind: 'take-profit', price: 362_000n, shares: 75, outcome: 'filled', fillPrice: 362_000n, place: 'before-close', seen: null, ...over,
})
const dayOf = (...rows: Row[]): IbAssumedDayLine => ({ date: '2026-12-09', close: 310_200n, high: 318_000n, flag: null, rows })
/** The line of the day's one row: after the day line, before the closing lines. */
const line = (day: IbAssumedDayLine, lang: Lang = 'en'): string => renderIbOrders({ ...VIEW, assumedDays: [day] }, lang).join('\n').split('\n')[2]!

// 10:00 New York on 2026-12-09 is 15:00 UTC (EST), 17:30 is 22:30 UTC.
const REGULAR = { by: 'candle', at: '2026-12-09T15:00:00.000Z', session: 'regular' } as const
const AFTER = { by: 'candle', at: '2026-12-09T22:30:00.000Z', session: 'post' } as const
const PRE = { by: 'candle', at: '2026-12-09T13:00:00.000Z', session: 'pre' } as const

describe('an assumed take-profit says where its price was seen', () => {
  test('a candle of the regular session: the half hour in New York time and the session', () => {
    const day = dayOf(takeProfit({ seen: REGULAR }))
    expect(line(day)).toBe('  filled      Sell limit 75 @ $36.20 (take-profit): the price was reached in the half hour from 10:00 New York (regular session).')
    expect(line(day, 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절): 10:00(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (정규장).')
  })

  test('a candle of the pre-market', () => {
    const day = dayOf(takeProfit({ seen: PRE }))
    expect(line(day)).toBe('  filled      Sell limit 75 @ $36.20 (take-profit): the price was reached in the half hour from 08:00 New York (pre-market).')
    expect(line(day, 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절): 08:00(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (프리마켓).')
  })

  test('a candle after the close ends with that', () => {
    const day = dayOf(takeProfit({ seen: AFTER, place: 'after-close' }))
    expect(line(day)).toBe('  filled      Sell limit 75 @ $36.20 (take-profit): the price was reached in the half hour from 17:30 New York (after hours), after the close.')
    expect(line(day, 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절): 17:30(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (장 마감 후). 종가 이후의 시간대입니다.')
  })

  test('the time follows New York in summer time too', () => {
    const day = dayOf(takeProfit({ seen: { by: 'candle', at: '2027-07-08T13:30:00.000Z', session: 'regular' } }))
    expect(line(day)).toContain('from 09:30 New York (regular session).')
  })

  test('a take-profit seen in the day\'s high, or in neither, has the plain filled line', () => {
    expect(line(dayOf(takeProfit({ seen: { by: 'day-high' } })))).toBe('  filled      Sell limit 75 @ $36.20 (take-profit) → 75 @ $36.20')
    expect(line(dayOf(takeProfit({})), 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절) → 75주 @ $36.20')
  })

  test('an uncertain take-profit has one text, whatever the high is', () => {
    const uncertain = takeProfit({ outcome: 'uncertain', fillPrice: null, place: null })
    for (const high of [318_000n, null]) {
      const day = { ...dayOf(uncertain), high }
      expect(line(day)).toBe('  uncertain   Sell limit 75 @ $36.20 (take-profit): the stored prices do not show it reached while the order was live. If it filled, book it as a take-profit fill.')
      expect(line(day, 'ko')).toBe('  불확실  매도 지정가 75주 @ $36.20 (익절): 저장된 가격으로는 주문이 유효한 동안 이 가격에 도달하지 않았습니다. 체결되었다면 익절 체결로 기록하세요.')
    }
  })

  test('the two old uncertain texts are one, and the session words are in both languages', () => {
    expect(catalogEntry('ib-assumed-uncertain-nohigh')).toBeUndefined()
    for (const key of ['ib-session-pre', 'ib-session-regular', 'ib-session-post', 'ib-assumed-filled-seen', 'ib-assumed-filled-seen-after'] satisfies MsgKey[]) {
      expect(CATALOG[key]?.en).toBeTruthy()
      expect(CATALOG[key]?.ko).toBeTruthy()
    }
    expect(CATALOG['ib-assumed-uncertain']?.en).not.toContain('{high}')
    expect(CATALOG['ib-assumed-uncertain']?.ko).not.toContain('{high}')
  })
})
