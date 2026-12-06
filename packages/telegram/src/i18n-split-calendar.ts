import type { MsgEntry } from './i18n'

/** The notices of the split calendar: a split appears for a tracked ticker (or is no longer listed), a decision opens for the owner, and the line of a split announcement that the calendar did not list. */
export const SPLIT_CALENDAR_CATALOG: Record<string, MsgEntry> = {
  'calendar-split': {
    en: 'Split calendar: {ticker} {numerator}-for-{denominator} on {date}. {runs}',
    ko: '분할 일정: {ticker} {date}에 {numerator}대 {denominator} 분할. {runs}',
  },
  'calendar-split-unread': {
    en: 'Split calendar: {ticker} lists a split on {date} whose ratio could not be read ("{text}"). {runs}',
    ko: '분할 일정: {ticker}의 분할이 {date}에 예정되어 있으나 비율을 읽지 못했습니다("{text}"). {runs}',
  },
  'calendar-split-gone': {
    en: 'Split calendar: the split of {ticker} listed for {date} is no longer on the list.',
    ko: '분할 일정: {date}에 예정되어 있던 {ticker}의 분할이 목록에서 사라졌습니다.',
  },
  'calendar-gone-orders': {
    en: 'If a run\'s orders waited for this split today, send them again from the run\'s page.',
    ko: '오늘 이 분할을 기다리느라 런의 주문이 나가지 않았다면, 런 페이지에서 주문을 다시 보내세요.',
  },
  'calendar-gone-sent': {
    en: 'The orders of {list} that waited for it today were sent.',
    ko: '오늘 이 분할을 기다리던 {list}의 주문을 보냈습니다.',
  },
  'calendar-runs': { en: 'Runs on this ticker: {list}.', ko: '이 종목의 런: {list}.' },
  'calendar-no-run': { en: 'No run is on this ticker.', ko: '이 종목을 거래하는 런이 없습니다.' },
  'decision-prices-changed': {
    en: 'Price candles for {ticker} are not being stored: the provider\'s prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page ("Needs your decision").',
    ko: '{ticker}의 가격 캔들을 저장하지 않고 있습니다: 가격 제공처의 가격이 바뀌었는데 보고된 분할도 분할 일정도 이를 설명하지 못합니다. 설정 페이지의 "결정이 필요한 항목"에서 결정하세요.',
  },
  'decision-not-seen': {
    en: 'The split calendar listed {ticker} {ratio} for {date}; the price provider shows neither a report nor a price change. Decide on the Settings page ("Needs your decision").',
    ko: '분할 일정에 {ticker}의 분할({ratio})이 {date}로 올라 있었지만, 가격 제공처는 보고도 가격 변동도 보여 주지 않습니다. 설정 페이지의 "결정이 필요한 항목"에서 결정하세요.',
  },
  'decision-not-seen-restarted': {
    en: 'The split calendar listed {ticker} {ratio} for {date}; the price provider has not reported it, and this ticker\'s candles were started again on {restarted} after its prices changed. Decide on the Settings page ("Needs your decision").',
    ko: '분할 일정에 {ticker}의 분할({ratio})이 {date}로 올라 있었지만, 가격 제공처는 이를 보고하지 않았고, 이 종목의 캔들은 가격이 바뀐 뒤 {restarted}에 다시 시작되었습니다. 설정 페이지의 "결정이 필요한 항목"에서 결정하세요.',
  },
  'decision-ratios-differ': {
    en: '{ticker}: the split calendar lists {calendarRatio} for {date}; the price provider reported {recordedRatio}, which is what is recorded. Decide on the Settings page ("Needs your decision").',
    ko: '{ticker}: 분할 일정에는 {date}에 {calendarRatio} 분할이 올라 있지만, 가격 제공처는 {recordedRatio} 분할을 보고했고, 기록된 것은 가격 제공처의 분할입니다. 설정 페이지의 "결정이 필요한 항목"에서 결정하세요.',
  },
  'ratio-split': { en: '{num}-for-{den}', ko: '{num}대 {den}' },
  'ratio-unread': { en: 'a split ("{text}")', ko: '읽을 수 없는 비율 "{text}"' },
  'split-recorded-not-on-calendar': {
    en: 'This split is not on the split calendar.',
    ko: '이 분할은 분할 일정에 없습니다.',
  },
}
