import { describe, expect, test } from 'bun:test'
import { t } from '../src/i18n'
import { PRICE_BARS_CATALOG } from '../src/i18n-price-bars'
import { catalogEntry } from './catalog-entry'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('the price candle notice texts', () => {
  test('the English texts are the ones the design words, with the tickers filled in', () => {
    expect(t('bars-behind', 'en', { tickers: 'TQQQ, NVDA' })).toBe(
      'Price candles are behind for TQQQ, NVDA: nothing new was stored for the last trading day. The app tries again every 30 minutes; the Settings page shows each ticker\'s state.',
    )
    expect(t('bars-terms-changed', 'en', { tickers: 'SOXL' })).toBe(
      'Price candles for SOXL are not being stored: the provider\'s prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page ("Needs your decision").',
    )
    expect(t('bars-terms-explained', 'en', { tickers: 'SOXL, QID' })).toBe(
      'Price candles for SOXL, QID wait for a split to be recorded or for the provider\'s candles to follow it. Nothing to do.',
    )
    expect(t('bars-decisions', 'en', { items: 'SOXL (calendar), QID (calendar)' })).toBe(
      'Waiting for your decision on the Settings page ("Needs your decision"): SOXL (calendar), QID (calendar).',
    )
    expect(t('bars-calendar-stale', 'en', { date: '2026-12-08' })).toBe('The split calendar could not be read since 2026-12-08.')
    expect(t('bars-calendar-never', 'en')).toBe('The split calendar has not been read yet.')
    expect(t('bars-no-candles', 'en', { tickers: 'ZZZ, QQQ1' })).toBe(
      'No price candles have been fetched yet for ZZZ, QQQ1. The Settings page shows why; the app tries again every 30 minutes.',
    )
  })

  test('the Korean texts name the tickers too', () => {
    expect(t('bars-behind', 'ko', { tickers: 'TQQQ, NVDA' })).toContain('TQQQ, NVDA')
    expect(t('bars-terms-changed', 'ko', { tickers: 'SOXL' })).toContain('SOXL')
    expect(t('bars-no-candles', 'ko', { tickers: 'ZZZ' })).toContain('ZZZ')
    expect(t('bars-terms-explained', 'ko', { tickers: 'QID' })).toContain('QID')
    expect(t('bars-decisions', 'ko', { items: 'QID (calendar)' })).toContain('QID (calendar)')
    expect(t('bars-calendar-stale', 'ko', { date: '2026-12-08' })).toContain('2026-12-08')
    expect(t('bars-behind', 'ko', { tickers: 'A' })).not.toContain('{')
    expect(t('bars-calendar-never', 'ko')).toMatch(/[가-힣]/)
  })

  test('the Korean unexplained-hold text says the provider reports (보고) the split and where to decide', () => {
    const ko = t('bars-terms-changed', 'ko', { tickers: 'SOXL' })
    expect(ko).toContain('보고')
    expect(ko).toContain('설정 페이지')
    expect(ko).toContain('"결정이 필요한 항목"')
    expect(ko).not.toContain('직접 입력')
  })

  test('every text is registered in the catalog with the same placeholders in each language', () => {
    for (const [key, entry] of Object.entries(PRICE_BARS_CATALOG)) {
      expect(catalogEntry(key)).toBe(entry)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
    for (const key of ['bars-behind', 'bars-failing', 'bars-no-candles', 'bars-released', 'bars-terms-changed', 'bars-terms-explained'] satisfies (keyof typeof PRICE_BARS_CATALOG)[]) expect(placeholders(PRICE_BARS_CATALOG[key].en)).toEqual(['tickers'])
    expect(placeholders(PRICE_BARS_CATALOG['bars-decisions']!.en)).toEqual(['items'])
    expect(placeholders(PRICE_BARS_CATALOG['bars-calendar-stale']!.en)).toEqual(['date'])
    expect(placeholders(PRICE_BARS_CATALOG['bars-calendar-never']!.en)).toEqual([])
    expect(placeholders(PRICE_BARS_CATALOG['bars-calendar-refused']!.en)).toEqual(['date', 'listed', 'missing'])
    expect(placeholders(PRICE_BARS_CATALOG['bars-calendar-kept']!.en)).toEqual(['date', 'missing'])
    expect(placeholders(PRICE_BARS_CATALOG['bars-removal']!.en)).toEqual(['date', 'tickers'])
    expect(Object.keys(PRICE_BARS_CATALOG).sort()).toEqual(['bars-behind', 'bars-calendar-kept', 'bars-calendar-never', 'bars-calendar-refused', 'bars-calendar-stale', 'bars-decisions', 'bars-failing', 'bars-no-candles', 'bars-released', 'bars-removal', 'bars-terms-changed', 'bars-terms-explained'])
  })
})
