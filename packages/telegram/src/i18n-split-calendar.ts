import type { MsgEntry } from './i18n'

/** The notice that a split appears on the split calendar for a tracked ticker (or is no longer listed), with the runs on the ticker. */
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
  'calendar-runs': { en: 'Runs on this ticker: {list}.', ko: '이 종목의 런: {list}.' },
  'calendar-no-run': { en: 'No run is on this ticker.', ko: '이 종목을 거래하는 런이 없습니다.' },
}
