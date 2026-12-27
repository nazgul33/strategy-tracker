import { describe, test, expect } from 'bun:test'
import { renderIbOrders, type IbAssumedDayLine, type IbOrdersView } from '../src/ib'
import { assumedDayBlocks, assumedSplitLines, type IbAssumedSplitLine } from '../src/ib-assumed'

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

// 10:00 New York on 2026-12-09 is 15:00 UTC (EST), 17:30 is 22:30 UTC.
const REGULAR = { by: 'candle', at: '2026-12-09T15:00:00.000Z', session: 'regular' } as const
const AFTER = { by: 'candle', at: '2026-12-09T22:30:00.000Z', session: 'post' } as const
const PRE = { by: 'candle', at: '2026-12-09T13:00:00.000Z', session: 'pre' } as const

const takeProfit = (over: Partial<Row>): Row => ({
  side: 'sell', type: 'limit', kind: 'take-profit', price: 362_000n, shares: 75, outcome: 'filled', fillPrice: 362_000n, place: 'before-close', seen: null, ...over,
})
const dayOf = (...rows: Row[]): IbAssumedDayLine => ({ date: '2026-12-09', close: 310_200n, high: 318_000n, flag: null, rows })
/** The line of the day's one row: after the day line, before the closing lines. */
const line = (day: IbAssumedDayLine, lang: Lang = 'en'): string => renderIbOrders({ ...VIEW, assumedDays: [day] }, lang).join('\n').split('\n')[2]!

describe('the lines of an assumed day or split', () => {
  test('a take-profit seen in a candle says the half hour in New York time and the session; any other has the plain filled line', () => {
    const regular = dayOf(takeProfit({ seen: REGULAR }))
    expect(line(regular)).toBe('  filled      Sell limit 75 @ $36.20 (take-profit): the price was reached in the half hour from 10:00 New York (regular session).')
    expect(line(regular, 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절): 10:00(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (정규장).')

    const pre = dayOf(takeProfit({ seen: PRE }))
    expect(line(pre)).toBe('  filled      Sell limit 75 @ $36.20 (take-profit): the price was reached in the half hour from 08:00 New York (pre-market).')
    expect(line(pre, 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절): 08:00(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (프리마켓).')

    const after = dayOf(takeProfit({ seen: AFTER, place: 'after-close' }))
    expect(line(after)).toBe('  filled      Sell limit 75 @ $36.20 (take-profit): the price was reached in the half hour from 17:30 New York (after hours), after the close.')
    expect(line(after, 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절): 17:30(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (장 마감 후). 종가 이후의 시간대입니다.')

    expect(line(dayOf(takeProfit({ seen: { by: 'day-high' } })))).toBe('  filled      Sell limit 75 @ $36.20 (take-profit) → 75 @ $36.20')
    expect(line(dayOf(takeProfit({})), 'ko')).toBe('  체결  매도 지정가 75주 @ $36.20 (익절) → 75주 @ $36.20')
  })

  test('a row with a price that is missing reads "unknown", not "?"', () => {
    const day = dayOf(takeProfit({ price: null, shares: 5, outcome: 'uncertain', fillPrice: null, place: null }))
    const lineOf = (lang: Lang) => (assumedDayBlocks([day], lang)[0] as string[])[1]!
    expect(lineOf('en')).toBe('  uncertain   Sell limit 5 @ unknown (take-profit): the stored prices do not show it reached while the order was live. If it filled, book it as a take-profit fill.')
    expect(lineOf('ko')).toContain('5주 @ 알 수 없음')
    for (const lang of ['en', 'ko'] as const) expect(assumedDayBlocks([day], lang).flat().join('\n')).not.toContain('?')
  })

  test('a no-close day whose early take-profit counts says only that one is assumed, with its candle and session', () => {
    const day: IbAssumedDayLine = {
      date: '2026-12-09', close: null, high: null, flag: 'no-close', rows: [], early: { shares: 75, price: 362_000n, at: REGULAR.at, session: 'regular' },
    }
    const flagLine = (lang: Lang) => renderIbOrders({ ...VIEW, assumedDays: [day] }, lang).join('\n').split('\n').find((l) => l.startsWith('2026-12-09:'))
    expect(flagLine('en')).toBe(
      '2026-12-09: no close is stored for that day. Only its take-profit (75 @ $36.20) is assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Book that day\'s fills on the run page.',
    )
    expect(flagLine('ko')).toBe(
      '2026-12-09: 그날의 종가가 저장되어 있지 않습니다. 익절(75주 @ $36.20)만 체결된 것으로 가정합니다: 10:00(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 (정규장). 런 페이지에서 그날의 체결을 기록하세요.',
    )
  })

  test('a split that takes the last share says the shares round down to none and how to answer with the cash, for the provider and for the owner', () => {
    const emptied: IbAssumedSplitLine = {
      effectiveOn: '2026-12-08', ratioNum: 1, ratioDen: 10, source: 'provider', sharesBefore: 9, avgBefore: 100_000n, shares: 0, avg: null,
    }
    const owner: IbAssumedSplitLine = { ...emptied, source: 'owner' }
    expect(assumedSplitLines([emptied], 'en')).toEqual([
      'The provider reports a 1-for-10 split on 2026-12-08. Assumed until you answer: it rounds the run\'s 9 sh down to none. If your broker paid cash for them, answer with "fix shares and price" and the cash received.',
      'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.',
    ])
    expect(assumedSplitLines([owner], 'en')[0]).toBe(
      'A 1-for-10 split on 2026-12-08 was entered by hand. Assumed until you answer: it rounds the run\'s 9 sh down to none. If your broker paid cash for them, answer with "fix shares and price" and the cash received.',
    )
    expect(assumedSplitLines([emptied], 'ko')[0]).toBe(
      '가격 제공처가 2026-12-08에 1대 10 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 9주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 "수량과 가격 수정"으로 받은 현금과 함께 답하세요.',
    )
    expect(assumedSplitLines([owner], 'ko')[0]).toBe(
      '2026-12-08의 1대 10 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 9주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 "수량과 가격 수정"으로 받은 현금과 함께 답하세요.',
    )
  })
})
