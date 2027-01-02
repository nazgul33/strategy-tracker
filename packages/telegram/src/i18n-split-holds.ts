import type { MsgEntry } from './i18n'

/** The texts of an MR and VR split answer: the buttons, the replies and the notice lines, and what a Yes on a fill says when the run is held for a split or has answered one. */
export const SPLIT_HOLD_CATALOG = {
  'confirm-err-split-held': {
    en: 'This run is paused for a stock split: answer the split question first (on Telegram or the run page), then confirm this fill.',
    ko: '이 런은 주식 분할 때문에 일시정지 상태입니다. 먼저 분할 질문에 답한 뒤(텔레그램 또는 런 페이지) 이 체결을 확인하세요.',
  },
  'confirm-err-split-answered': {
    en: 'This run already answered the split and this fill is dated before it: take the answer back on the run page, book the fill, then answer again.',
    ko: '이 런은 이미 분할에 답했고 이 체결은 분할 이전 날짜입니다. 런 페이지에서 답을 취소하고 체결을 기록한 뒤 다시 답하세요.',
  },
  'split-hold-ratio-unknown': { en: 'ratio unknown', ko: '비율을 알 수 없음' },
  'split-hold-ratio-needed': {
    en: 'This split has no ratio yet, so Confirm cannot answer it. Answer on the run\'s page with the ratio, or press No split.',
    ko: '이 분할은 비율을 알 수 없어 확인으로 답할 수 없습니다. 런 페이지에서 비율을 입력해 답하거나 "분할 없음"을 누르세요.',
  },
  'split-hold-btn-confirm': { en: 'Confirm', ko: '확인' },
  'split-hold-btn-none': { en: 'No split', ko: '분할 없음' },
  'split-hold-answered': {
    en: '{strategy} run #{id} "{name}": {ticker} {numerator}-for-{denominator} on {date} answered. Shares after: {after} (from {before}), cash in lieu {cash}.',
    ko: '{strategy} 런 #{id} "{name}": {ticker} {date} {numerator}대 {denominator} 분할에 답했습니다. 분할 후 수량: {after}주 ({before}주에서), 현금 정산 {cash}.',
  },
  'split-hold-answered-none': {
    en: '{strategy} run #{id} "{name}": {ticker} {numerator}-for-{denominator} on {date} answered: no split. The run goes on as it was.',
    ko: '{strategy} 런 #{id} "{name}": {ticker} {date} {numerator}대 {denominator} 분할에 "분할 없음"으로 답했습니다. 런은 그대로 이어집니다.',
  },
  'split-hold-answered-auto-unknown': {
    en: '{strategy} run #{id} "{name}": the split of {ticker} on {date} ({ratio}) was answered by itself: the run held no shares.',
    ko: '{strategy} 런 #{id} "{name}": {ticker} {date} 분할({ratio})은(는) 보유 수량이 없어 자동으로 답했습니다.',
  },
  'split-hold-answered-none-unknown': {
    en: '{strategy} run #{id} "{name}": the split of {ticker} on {date} ({ratio}) answered: no split. The run goes on as it was.',
    ko: '{strategy} 런 #{id} "{name}": {ticker} {date} 분할({ratio})에 "분할 없음"으로 답했습니다. 런은 그대로 이어집니다.',
  },
  'split-hold-already': { en: 'Already answered. {answer}', ko: '이미 답했습니다. {answer}' },
  'split-hold-stale': {
    en: 'This question is out of date: the run changed, or the split was answered another way. Open the run\'s page for the current question.',
    ko: '이 질문은 더 이상 유효하지 않습니다. 런이 바뀌었거나 다른 방법으로 이미 답했습니다. 런 페이지에서 현재 질문을 확인하세요.',
  },
  'split-hold-figures': {
    en: 'Current figures: shares after {after} (from {before}), cash in lieu {cash}. Press Confirm below to answer with them, or answer on the run\'s page.',
    ko: '현재 수치: 분할 후 수량 {after}주 ({before}주에서), 현금 정산 {cash}. 아래 확인을 눌러 이 수치로 답하거나 런 페이지에서 답하세요.',
  },
  'split-hold-figures-changed': {
    en: 'The figures changed since this question was sent.',
    ko: '이 질문을 보낸 뒤 수치가 바뀌었습니다.',
  },
  'split-hold-failed': { en: 'That did not work. Answer on the run\'s page.', ko: '처리하지 못했습니다. 런 페이지에서 답하세요.' },
  'reason-split': { en: 'the stock split', ko: '주식 분할' },
  'split-recorded-answered': {
    en: 'MR and VR runs that already answered it keep their answer: {list}.',
    ko: 'MR과 VR 런 중 이미 답한 런은 그 답을 유지합니다: {list}.',
  },
  'split-recorded-answer-differs': {
    en: '#{id} {name} answered {answered}, the provider records {recorded}. Your answer stands, and the app\'s orders go by it. If {recorded} is right, press Take back on the run\'s page, while it is still allowed, and answer again. Orders at the broker are yours to judge.',
    ko: '#{id} {name}: 답변 {answered}, 가격 제공처 기록 {recorded}. 답은 그대로이며, 앱의 주문은 그 답을 따릅니다. {recorded}이(가) 맞으면 답 취소가 아직 가능한 동안 런 페이지에서 \'답 취소\'를 누르고 다시 답하세요. 증권사에 넣은 주문은 직접 판단하세요.',
  },
  'split-recorded-no-split': { en: 'no split', ko: '분할 없음' },
  'split-hold-taken-back': {
    en: 'The split answer for {ticker} was taken back. The ladder sent after it no longer applies, and the run is paused again.',
    ko: '{ticker} 분할 답변을 취소했습니다. 그 뒤에 보낸 주문 사다리는 더 이상 유효하지 않으며, 런은 다시 일시정지됩니다.',
  },
  'split-notice-none-new': {
    en: 'No run started before this split is paused for it.',
    ko: '이 분할 이전에 시작한 런 중 이 분할로 일시정지되는 런은 없습니다.',
  },
} satisfies Record<string, MsgEntry>
