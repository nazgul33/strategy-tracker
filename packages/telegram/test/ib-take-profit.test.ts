import { describe, expect, test } from 'bun:test'
import { IB_TAKE_PROFIT_CATALOG } from '../src/i18n-ib-take-profit'
import { renderIbTakeProfit, type IbTakeProfitView } from '../src/ib-take-profit'
import { catalogEntry } from './catalog-entry'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

// 15:00 UTC on 2026-12-03 is 10:00 in New York.
const AT = '2026-12-03T15:00:00.000Z'
const base: IbTakeProfitView = {
  name: 'Run A', ticker: 'IBTQ', price: 521_000n, shares: 10, date: '2026-12-03', kind: 'assumed',
  seen: { by: 'candle', at: AT, session: 'regular' },
}

describe('the take-profit notice', () => {
  test('the assumed line names the price, the half hour and the session', () => {
    expect(renderIbTakeProfit(base, 'en')).toBe(
      'Run A (IBTQ): the take-profit price $52.10 was reached in the half hour from 10:00 New York (regular session). 10 sh are assumed sold at $52.10. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day is over.',
    )
  })

  test('the session word follows the candle, and the time is New York time in summer too', () => {
    expect(renderIbTakeProfit({ ...base, seen: { by: 'candle', at: '2026-12-03T22:30:00.000Z', session: 'post' } }, 'en')).toContain('from 17:30 New York (after hours)')
    expect(renderIbTakeProfit({ ...base, seen: { by: 'candle', at: '2026-12-03T09:00:00.000Z', session: 'pre' } }, 'en')).toContain('from 04:00 New York (pre-market)')
    expect(renderIbTakeProfit({ ...base, seen: { by: 'candle', at: '2026-07-01T13:30:00.000Z', session: 'regular' } }, 'en')).toContain('from 09:30 New York')
  })

  test('the settled line says that nothing is assumed', () => {
    expect(renderIbTakeProfit({ ...base, kind: 'settled' }, 'en')).toBe(
      'Run A (IBTQ): the take-profit price $52.10 was reached in the half hour from 10:00 New York (regular session), but 2026-12-03 is already settled, so nothing is assumed. If the order filled, book it on the run\'s page.',
    )
  })

  test('the misfit line says that the fills do not hold with the sale; it is always a candle, never a day\'s high', () => {
    const view: IbTakeProfitView = { ...base, kind: 'misfit', seen: { by: 'candle', at: AT, session: 'regular' } }
    expect(renderIbTakeProfit(view, 'en')).toBe(
      'Run A (IBTQ): the take-profit price $52.10 was reached in the half hour from 10:00 New York (regular session), but the run\'s fills do not hold with that sale, so nothing is assumed sold. If the order filled, book it on the run\'s page.',
    )
    const ko = renderIbTakeProfit(view, 'ko')
    expect(ko).not.toContain('{')
    expect(ko).toContain('10:00(뉴욕 시간)')
    // @ts-expect-error a misfit early day has no day's-high form (no `ib-take-profit-misfit-high` text)
    const noHigh: IbTakeProfitView = { ...base, kind: 'misfit', seen: { by: 'day-high', high: 523_000n } }
    expect(noHigh.kind).toBe('misfit')
  })

  test('the day\'s high alone says the regular session and the high', () => {
    const seen = { by: 'day-high', high: 523_000n } as const
    expect(renderIbTakeProfit({ ...base, seen }, 'en')).toBe(
      'Run A (IBTQ): the take-profit price $52.10 was reached in the regular session (the day\'s high was $52.30). 10 sh are assumed sold at $52.10. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day is over.',
    )
    expect(renderIbTakeProfit({ ...base, seen, kind: 'settled' }, 'en')).toBe(
      'Run A (IBTQ): the take-profit price $52.10 was reached in the regular session (the day\'s high was $52.30), but 2026-12-03 is already settled, so nothing is assumed. If the order filled, book it on the run\'s page.',
    )
  })

  test('the Korean texts say the same, with every placeholder filled', () => {
    for (const view of [base, { ...base, kind: 'settled' as const }, { ...base, seen: { by: 'day-high', high: 523_000n } as const }, { ...base, kind: 'settled' as const, seen: { by: 'day-high', high: 523_000n } as const }]) {
      const ko = renderIbTakeProfit(view, 'ko')
      expect(ko).not.toContain('{')
      expect(ko).toContain('Run A (IBTQ)')
      expect(ko).toContain('$52.10')
      expect(ko).toMatch(/[가-힣]/)
    }
    expect(renderIbTakeProfit(base, 'ko')).toContain('10:00(뉴욕 시간)')
    expect(renderIbTakeProfit(base, 'ko')).toContain('정규장')
    expect(renderIbTakeProfit({ ...base, kind: 'settled' }, 'ko')).toContain('2026-12-03')
    expect(renderIbTakeProfit({ ...base, seen: { by: 'day-high', high: 523_000n } }, 'ko')).toContain('$52.30')
  })

  test('the four texts are in the shared catalog with the same placeholders in both languages', () => {
    expect(Object.keys(IB_TAKE_PROFIT_CATALOG).sort()).toEqual([
      'ib-take-profit-assumed', 'ib-take-profit-assumed-high', 'ib-take-profit-misfit', 'ib-take-profit-settled', 'ib-take-profit-settled-high',
      'ib-take-profit-withdrawn', 'ib-take-profit-withdrawn-day',
    ])
    for (const [key, entry] of Object.entries(IB_TAKE_PROFIT_CATALOG)) {
      expect(catalogEntry(key)).toBe(entry)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
  })
})
