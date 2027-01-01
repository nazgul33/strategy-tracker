import type { MsgEntry } from './i18n'

/** The split-recorded notice: head, the runs by what they do with it, and the notes after it; and the calendar notice's line of the runs to pause. */
export const SPLIT_RECORDED_CATALOG = {
  'split-recorded-head': {
    en: '{ticker}: the provider reports a {num}-for-{den} split on {date}. The stored prices were refreshed.',
    ko: '{ticker}: 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.',
  },
  'split-recorded-head-replaced': {
    en: '{ticker}: the provider now reports a {num}-for-{den} split on {date}. It replaces the split entered by hand. The stored prices were refreshed.',
    ko: '{ticker}: 가격 제공처가 이제 {date}의 {num}대 {den} 분할을 보고합니다. 직접 입력한 분할을 대체했고, 저장된 가격을 새로 받았습니다.',
  },
  'split-recorded-ib': {
    en: 'IB runs assume it until you answer: {list}. Answer on the run\'s page, or with "Split as assumed" under its next orders message.',
    ko: 'IB 런은 답하기 전까지 분할을 가정합니다: {list}. 런 페이지에서 답하거나, 다음 주문 메시지 아래의 "가정대로 분할" 버튼으로 답하세요.',
  },
  'split-recorded-runs-unknown': {
    en: 'The runs on this ticker could not be listed. An Infinite Buying run on it assumes the split until you answer it on the run\'s page.',
    ko: '이 종목의 런 목록을 읽지 못했습니다. 이 종목의 무한매수 런은 런 페이지에서 답하기 전까지 분할을 가정합니다.',
  },
  'split-recorded-ib-answered': {
    en: 'IB runs that already have an answer for that day keep it: {list}.',
    ko: '그날에 이미 답이 있는 IB 런은 그 답을 유지합니다: {list}.',
  },
  'split-recorded-ib-mismatch': {
    en: 'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: {list}.',
    ko: '다른 비율로 답한 IB 런이 있습니다. 답을 취소하고 다시 답하거나 수량과 가격을 수정하세요: {list}.',
  },
  'split-recorded-paused-answer': {
    en: 'Paused until you answer: {list}. Answer in the split message or on the run\'s page.',
    ko: '답하기 전까지 일시정지됩니다: {list}. 분할 메시지 또는 런 페이지에서 답하세요.',
  },
  'split-recorded-paused-resume': {
    en: 'Paused until you press Resume: {list}. Check your orders at the broker, then press Resume in the split message or on the run\'s page.',
    ko: '재개를 누를 때까지 일시정지됩니다: {list}. 증권사의 주문을 확인한 뒤 분할 메시지 또는 런 페이지에서 재개를 누르세요.',
  },
  'calendar-paused': {
    en: 'On {date} {list} will be paused until you answer or press Resume.',
    ko: '{date}에 {list} 런은 일시정지되며, 답하거나 재개를 누를 때까지 유지됩니다.',
  },
  'split-recorded-none': { en: 'No active or paused run trades it.', ko: '이 종목을 거래하는 활성 또는 일시정지 런이 없습니다.' },
  'split-recorded-near-owner': {
    en: 'A split entered by hand is recorded for {date}. If it is the same split, take its answers back and remove it, or it counts twice.',
    ko: '직접 입력한 분할이 {date}에 기록되어 있습니다. 같은 분할이라면 그 답을 취소하고 삭제하세요. 그렇지 않으면 두 번 반영됩니다.',
  },
} satisfies Record<string, MsgEntry>
