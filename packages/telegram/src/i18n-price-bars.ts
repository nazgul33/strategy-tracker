import type { MsgEntry } from './i18n'

/** The once-a-day notice about the 30-minute price candles: a ticker that fell behind, one whose fetches keep failing, one that recovered from a hold, one the collector stopped storing (with or without an explanation), one that has no candle at all, the open calendar decisions and a split calendar that could not be read. */
export const PRICE_BARS_CATALOG = {
  'bars-behind': {
    en: 'Price candles are behind for {tickers}: nothing new was stored for the last trading day. The app tries again every 30 minutes; the Settings page shows each ticker\'s state.',
    ko: '{tickers}의 가격 캔들이 뒤처져 있습니다: 지난 거래일의 새 캔들이 저장되지 않았습니다. 앱이 30분마다 다시 시도하며, 설정 페이지에서 각 종목의 상태를 볼 수 있습니다.',
  },
  'bars-terms-changed': {
    en: 'Price candles for {tickers} are not being stored: the provider\'s prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page ("Needs your decision").',
    ko: '{tickers}의 가격 캔들을 저장하지 않고 있습니다: 가격 제공처의 가격이 바뀌었는데 보고된 분할도 분할 일정도 이를 설명하지 못합니다. 설정 페이지의 "결정이 필요한 항목"에서 결정하세요.',
  },
  'bars-terms-explained': {
    en: 'Price candles for {tickers} wait for a split to be recorded or for the provider\'s candles to follow it. Nothing to do.',
    ko: '{tickers}의 가격 캔들은 분할이 기록되거나 가격 제공처의 캔들이 분할을 따라올 때까지 기다리고 있습니다. 할 일은 없습니다.',
  },
  'bars-no-candles': {
    en: 'No price candles have been fetched yet for {tickers}. The Settings page shows why; the app tries again every 30 minutes.',
    ko: '아직 가격 캔들을 하나도 가져오지 못한 종목: {tickers}. 이유는 설정 페이지에서 볼 수 있으며, 앱이 30분마다 다시 시도합니다.',
  },
  'bars-failing': {
    en: 'Fetching price candles keeps failing for {tickers} (four runs or more in a row). The stored candles are kept and the app tries again every 30 minutes; the Settings page shows why.',
    ko: '가격 캔들 가져오기가 계속 실패하는 종목: {tickers} (네 번 이상 연속). 저장된 캔들은 그대로 두고 앱이 30분마다 다시 시도하며, 이유는 설정 페이지에서 볼 수 있습니다.',
  },
  'bars-released': {
    en: 'Price candles are stored again for {tickers}: the provider\'s prices agree with the stored candles.',
    ko: '다시 가격 캔들을 저장하는 종목: {tickers}. 가격 제공처의 가격이 저장된 캔들과 다시 일치합니다.',
  },
  'bars-decisions': {
    en: 'Waiting for your decision on the Settings page ("Needs your decision"): {items}.',
    ko: '설정 페이지의 "결정이 필요한 항목"에서 결정을 기다리는 항목: {items}.',
  },
  'bars-calendar-stale': {
    en: 'The split calendar could not be read since {date}.',
    ko: '{date} 이후 분할 일정을 읽지 못했습니다.',
  },
  'bars-calendar-never': {
    en: 'The split calendar has not been read yet.',
    ko: '분할 일정을 아직 읽지 못했습니다.',
  },
  'bars-calendar-refused': {
    en: 'The split calendar is refused since {date}: its list lacks {missing} of the {listed} upcoming splits it listed before. Nothing on the list is used until the splits are listed again or you accept the new list (the question of {date}, or the Settings page).',
    ko: '분할 일정 읽기를 거부하고 있습니다 (시작: {date}). 목록에서 이전 예정 분할이 빠졌습니다 (빠진 수: {missing}, 이전 목록: {listed}). 분할이 다시 올라오거나 새 목록을 받아들일 때까지 목록의 어떤 내용도 쓰지 않습니다 (질문 또는 설정 페이지).',
  },
  'bars-calendar-kept': {
    en: 'The split calendar is still refused since {date}, as you chose: its list lacks {missing} upcoming splits it listed before. Nothing on the list is used; to accept the new list, use the Settings page.',
    ko: '선택하신 대로 분할 일정 읽기를 계속 거부하고 있습니다 (시작: {date}). 목록에서 이전 예정 분할이 빠져 있습니다 (빠진 수: {missing}). 목록의 어떤 내용도 쓰지 않으며, 새 목록을 받아들이려면 설정 페이지를 이용하세요.',
  },
  'bars-removal': {
    en: 'The price candles of these unused tickers will be removed on {date}, 7 days from now: {tickers}. To keep a ticker\'s candles, start a run on it, add it to the list on the Settings page, or run a simulation on it.',
    ko: '사용하지 않는 다음 종목의 가격 캔들은 7일 뒤인 {date}에 삭제됩니다: {tickers}. 종목의 캔들을 보관하려면 그 종목으로 런을 시작하거나, 설정 페이지의 목록에 추가하거나, 시뮬레이션을 실행하세요.',
  },
} satisfies Record<string, MsgEntry>
