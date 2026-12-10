import type { MsgEntry } from './i18n'

/** The notices of the split calendar: a split appears for a tracked ticker (or is no longer listed), a decision opens for the owner, the refusal of a list that dropped most of its splits (the question, its buttons and answers), and the line of a split announcement that the calendar did not list. */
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
  'calendar-refusal-question': {
    en: '⚠️ Split calendar: the newest list lacks {missing} of the {listed} upcoming splits it listed before, for example {examples}. A list that drops most of its splits at once is usually broken, so the app refuses it and stores nothing from it; the stored splits stay as they were, and Infinite Buying runs still wait on them. Accept the new list (it is read again now and used as it is: the missing splits count as not listed, and turn gone if still missing at the next read), or keep refusing (until the missing splits are listed again).',
    ko: '⚠️ 분할 일정: 최신 목록에서 이전에 올라 있던 예정 분할이 빠졌습니다 (빠진 수: {missing}, 이전 목록: {listed}). 예: {examples}. 목록에서 분할 대부분이 한꺼번에 빠지면 보통 목록 오류이므로 앱은 이 목록을 거부하고 아무것도 저장하지 않습니다. 저장된 분할은 그대로이며 무한매수 런은 계속 그 분할을 기다립니다. 새 목록을 받아들이면 지금 다시 읽어 그대로 씁니다: 빠진 분할은 목록에 없는 것으로 세고, 다음 읽기에도 없으면 사라진 것으로 처리합니다. 계속 거부하면 빠진 분할이 다시 올라올 때까지 거부합니다.',
  },
  'calendar-refusal-more': { en: 'and {n} more', ko: '외 {n}' },
  'calendar-refusal-accept': { en: 'Accept the new list', ko: '새 목록 받아들이기' },
  'calendar-refusal-keep': { en: 'Keep refusing', ko: '계속 거부' },
  'calendar-refusal-accepted': {
    en: 'Accepted: the split calendar\'s new list was read again and applied. The {missing} splits it lacks count as not listed; any still missing at the next read turns gone.',
    ko: '받아들였습니다: 분할 일정의 새 목록을 다시 읽어 적용했습니다. 빠진 분할은 목록에 없는 것으로 세며 (빠진 수: {missing}), 다음 읽기에도 없으면 사라진 것으로 처리합니다.',
  },
  'calendar-refusal-accepted-later': {
    en: 'Accepted. The list cannot be read just now; it is applied at the next read (04:15, 12:15 or 20:15 New York).',
    ko: '받아들였습니다. 지금은 목록을 읽을 수 없어 다음 읽기(뉴욕 시간 04:15, 12:15, 20:15)에 적용합니다.',
  },
  'calendar-refusal-applied': {
    en: 'Split calendar: the new list you accepted is applied.',
    ko: '분할 일정: 받아들이신 새 목록을 적용했습니다.',
  },
  'calendar-refusal-kept': {
    en: 'Kept refusing: nothing from the list is stored. The list is still read three times a day, and the refusal ends by itself when the missing splits are listed again. To accept later, use the Settings page.',
    ko: '계속 거부합니다: 목록에서 아무것도 저장하지 않습니다. 목록은 하루 세 번 계속 읽으며, 빠진 분할이 다시 올라오면 거부가 저절로 끝납니다. 나중에 받아들이려면 설정 페이지를 이용하세요.',
  },
  'calendar-refusal-stale': {
    en: 'This question is no longer current: {state}',
    ko: '이 질문은 더 이상 유효하지 않습니다: {state}',
  },
  'calendar-refusal-stale-none': { en: 'the split calendar is read as usual again.', ko: '분할 일정을 다시 평소대로 읽고 있습니다.' },
  'calendar-refusal-stale-newer': { en: 'a newer question was sent; answer that one.', ko: '더 최근 질문이 있으니 그 질문에 답하세요.' },
  'calendar-refusal-failed': {
    en: 'Your answer could not be saved. Answer on the Settings page.',
    ko: '답을 저장하지 못했습니다. 설정 페이지에서 답하세요.',
  },
  'calendar-refusal-ended': {
    en: 'Split calendar: the splits that went missing on {date} are listed again; the list is read as usual and no answer is needed any more.',
    ko: '분할 일정: 빠졌던 분할이 다시 올라왔습니다 (시작: {date}). 목록을 평소대로 읽으며 더 이상 답할 필요가 없습니다.',
  },
}
