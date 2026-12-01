import type { MsgEntry } from './i18n'

/** The once-a-day notice about the 30-minute price candles: a ticker that fell behind, a ticker the collector stopped storing. */
export const PRICE_BARS_CATALOG: Record<string, MsgEntry> = {
  'bars-behind': {
    en: 'Price candles are behind for {tickers}: nothing new was stored for the last trading day. The app tries again every 30 minutes.',
    ko: '{tickers}의 가격 캔들이 뒤처져 있습니다: 지난 거래일의 새 캔들이 저장되지 않았습니다. 앱이 30분마다 다시 시도합니다.',
  },
  'bars-terms-changed': {
    en: 'Price candles for {tickers} are not being stored: the provider\'s prices changed like a stock split that is not recorded. Check the ticker for a split.',
    ko: '{tickers}의 가격 캔들을 저장하지 않고 있습니다: 가격 제공처의 가격이 기록되지 않은 주식 분할처럼 바뀌었습니다. 종목의 분할을 확인하세요.',
  },
}
