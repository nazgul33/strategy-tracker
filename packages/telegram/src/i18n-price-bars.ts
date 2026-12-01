import type { MsgEntry } from './i18n'

/** The once-a-day notice about the 30-minute price candles: a ticker that fell behind, one the collector stopped storing, one that has no candle at all. */
export const PRICE_BARS_CATALOG: Record<string, MsgEntry> = {
  'bars-behind': {
    en: 'Price candles are behind for {tickers}: nothing new was stored for the last trading day. The app tries again every 30 minutes; the Settings page shows each ticker\'s state.',
    ko: '{tickers}의 가격 캔들이 뒤처져 있습니다: 지난 거래일의 새 캔들이 저장되지 않았습니다. 앱이 30분마다 다시 시도하며, 설정 페이지에서 각 종목의 상태를 볼 수 있습니다.',
  },
  'bars-terms-changed': {
    en: 'Price candles for {tickers} are not being stored: the provider\'s prices changed like a stock split that is not recorded. Collecting goes on by itself once the provider reports the split. If it never does, use "Start again" on the Settings page.',
    ko: '{tickers}의 가격 캔들을 저장하지 않고 있습니다: 가격 제공처의 가격이 기록되지 않은 주식 분할처럼 바뀌었습니다. 가격 제공처가 분할을 보고하면 수집이 저절로 이어집니다. 끝내 보고하지 않으면 설정 페이지에서 "다시 시작"을 사용하세요.',
  },
  'bars-no-candles': {
    en: 'No price candles could be fetched for {tickers}. Check the symbol on the Settings page; the app tries again every 30 minutes.',
    ko: '{tickers}의 가격 캔들을 하나도 가져오지 못했습니다. 설정 페이지에서 종목 코드를 확인하세요. 앱이 30분마다 다시 시도합니다.',
  },
}
