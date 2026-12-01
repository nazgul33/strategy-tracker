import { describe, expect, test } from 'bun:test'
import { CATALOG, t } from '../src/i18n'
import { PRICE_BARS_CATALOG } from '../src/i18n-price-bars'

describe('the price candle notice texts', () => {
  test('the English texts are the ones the design words, with the tickers filled in', () => {
    expect(t('bars-behind', 'en', { tickers: 'TQQQ, NVDA' })).toBe(
      'Price candles are behind for TQQQ, NVDA: nothing new was stored for the last trading day. The app tries again every 30 minutes; the Settings page shows each ticker\'s state.',
    )
    expect(t('bars-terms-changed', 'en', { tickers: 'SOXL' })).toBe(
      'Price candles for SOXL are not being stored: the provider\'s prices changed like a stock split that is not recorded. Collecting goes on by itself once the provider reports the split. If it never does, use "Start again" on the Settings page.',
    )
    expect(t('bars-no-candles', 'en', { tickers: 'ZZZ, QQQ1' })).toBe(
      'No price candles could be fetched for ZZZ, QQQ1. Check the symbol on the Settings page; the app tries again every 30 minutes.',
    )
  })

  test('the Korean texts name the tickers too', () => {
    expect(t('bars-behind', 'ko', { tickers: 'TQQQ, NVDA' })).toContain('TQQQ, NVDA')
    expect(t('bars-terms-changed', 'ko', { tickers: 'SOXL' })).toContain('SOXL')
    expect(t('bars-no-candles', 'ko', { tickers: 'ZZZ' })).toContain('ZZZ')
    expect(t('bars-behind', 'ko', { tickers: 'A' })).not.toContain('{')
  })

  test('the Korean terms-changed text says the provider reports (보고) the split and names the button', () => {
    const ko = t('bars-terms-changed', 'ko', { tickers: 'SOXL' })
    expect(ko).toContain('보고')
    expect(ko).toContain('설정')
    expect(ko).not.toContain('직접 입력')
  })

  test('the three texts are registered in the catalog with a {tickers} placeholder in each language', () => {
    for (const key of Object.keys(PRICE_BARS_CATALOG)) {
      expect(CATALOG[key]).toBe(PRICE_BARS_CATALOG[key]!)
      expect(CATALOG[key]!.en).toContain('{tickers}')
      expect(CATALOG[key]!.ko).toContain('{tickers}')
    }
    expect(Object.keys(PRICE_BARS_CATALOG).sort()).toEqual(['bars-behind', 'bars-no-candles', 'bars-terms-changed'])
  })
})
