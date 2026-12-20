import type { MsgEntry } from './i18n'

/** The texts of the MR and VR split pause: the question and its buttons, the replies, the digest, status and notice lines, and what a Yes on a fill says when the run is held for a split or has answered one. */
export const SPLIT_HOLD_CATALOG = {
  'confirm-err-split-held': {
    en: 'This run is held for a stock split: answer the split question first (on Telegram or the run page), then confirm this fill.',
    ko: '이 런은 주식 분할 때문에 보류 중입니다. 먼저 분할 질문에 답한 뒤(텔레그램 또는 런 페이지) 이 체결을 확인하세요.',
  },
  'confirm-err-split-answered': {
    en: 'This run already answered the split and this fill is dated before it: take the answer back on the run page, book the fill, then answer again.',
    ko: '이 런은 이미 분할에 답했고 이 체결은 분할 이전 날짜입니다. 런 페이지에서 답을 취소하고 체결을 기록한 뒤 다시 답하세요.',
  },
  'split-hold-question': {
    en: '{ticker} {numerator}-for-{denominator} on {date} ({source})\n{strategy} run #{id} "{name}" is held until you answer.\nShares after: {after} (from {before})   Cash in lieu: {cash}   (estimated)\nTo edit the figures, open the run\'s page.',
    ko: '{ticker} {numerator}대 {denominator} 분할, {date} ({source})\n{strategy} 런 #{id} "{name}"은(는) 답할 때까지 보류됩니다.\n분할 후 수량: {after}주 ({before}주에서)   현금 정산: {cash}   (추정)\n수치를 고치려면 런 페이지를 여세요.',
  },
  'split-hold-question-no-ratio': {
    en: 'A split of {ticker} is listed for {date}, ratio unknown. Answer it on the run\'s page, or say there was no split.\n{strategy} run #{id} "{name}" is held until you answer.',
    ko: '{ticker} 분할이 {date}에 예정되어 있지만 비율을 알 수 없습니다. 런 페이지에서 답하거나, 분할이 없었다고 답하세요.\n{strategy} 런 #{id} "{name}"은(는) 답할 때까지 보류됩니다.',
  },
  'split-hold-ratio-unknown': { en: 'ratio unknown', ko: '비율을 알 수 없음' },
  'split-hold-ratio-needed': {
    en: 'This split has no ratio yet, so Confirm cannot answer it. Answer on the run\'s page with the ratio, or press No split.',
    ko: '이 분할은 비율을 알 수 없어 확인으로 답할 수 없습니다. 런 페이지에서 비율을 입력해 답하거나 "분할 없음"을 누르세요.',
  },
  'split-hold-source-calendar': { en: 'Nasdaq calendar', ko: 'Nasdaq 캘린더' },
  'split-hold-source-provider': { en: 'provider', ko: '가격 제공처' },
  'split-hold-source-owner': { en: 'entered by hand', ko: '직접 입력' },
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
  'split-hold-fills-after': {
    en: 'The run has fills dated on or after the split\'s day, so it cannot be answered here. On the run\'s page, delete them, answer, then book them again.',
    ko: '이 런에는 분할일 이후 날짜의 체결이 있어 여기서 답할 수 없습니다. 런 페이지에서 그 체결을 삭제하고 답한 뒤 다시 기록하세요.',
  },
  'split-hold-failed': { en: 'That did not work. Answer on the run\'s page.', ko: '처리하지 못했습니다. 런 페이지에서 답하세요.' },
  'split-hold-digest-line': {
    en: '{strategy} run #{id} "{name}" ({ticker}) is held for the split of {date} ({ratio}). Answer on Telegram or the run\'s page.',
    ko: '{strategy} 런 #{id} "{name}" ({ticker})은(는) {date} 분할({ratio})로 보류 중입니다. 텔레그램 또는 런 페이지에서 답하세요.',
  },
  'split-hold-auto-line': {
    en: '{strategy} run #{id} "{name}" held no shares on the split of {ticker} on {date} ({ratio}), so it was answered by itself.',
    ko: '{strategy} 런 #{id} "{name}"은(는) {date} {ticker} 분할({ratio}) 당시 보유 수량이 없어 자동으로 답했습니다.',
  },
  'calendar-held': {
    en: 'On {date} {list} will be held until you answer the split question.',
    ko: '{date}에 {list} 런은 분할 질문에 답할 때까지 보류됩니다.',
  },
  'reason-split': { en: 'the stock split', ko: '주식 분할' },
  'split-hold-status-line': {
    en: '{strategy} run #{id} "{name}" ({ticker}): held for the split of {date}.',
    ko: '{strategy} 런 #{id} "{name}" ({ticker}): {date} 분할로 보류 중.',
  },
  'split-recorded-held': {
    en: 'MR and VR runs on it are held until you answer: {list}. Answer on Telegram or on the run\'s page.',
    ko: 'MR과 VR 런은 답하기 전까지 보류됩니다: {list}. 텔레그램 또는 런 페이지에서 답하세요.',
  },
  'split-recorded-answered': {
    en: 'MR and VR runs that already answered it keep their answer: {list}.',
    ko: 'MR과 VR 런 중 이미 답한 런은 그 답을 유지합니다: {list}.',
  },
  'split-recorded-answer-differs': {
    en: '#{id} {name} answered {answered}, the provider recorded {recorded}: check the answer.',
    ko: '#{id} {name}: 답변 {answered}, 가격 제공처 기록 {recorded}. 답을 확인하세요.',
  },
  'split-recorded-no-split': { en: 'no split', ko: '분할 없음' },
  'split-hold-taken-back': {
    en: 'The split answer for {ticker} was taken back. The ladder sent after it no longer applies, and the run is held again.',
    ko: '{ticker} 분할 답변을 취소했습니다. 그 뒤에 보낸 주문 사다리는 더 이상 유효하지 않으며, 런은 다시 보류됩니다.',
  },
  'split-notice-none-new': {
    en: 'No run started before this split is held.',
    ko: '이 분할 이전에 시작한 런 중 보류되는 런은 없습니다.',
  },
} satisfies Record<string, MsgEntry>
