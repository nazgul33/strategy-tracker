import type { MsgEntry } from './i18n'

/** The texts of the MR and VR split pause: what a Yes on a fill says when the run is held for a split or has answered one. */
export const SPLIT_HOLD_CATALOG: Record<string, MsgEntry> = {
  'confirm-err-split-held': {
    en: 'This run is held for a stock split: answer the split question first (on Telegram or the run page), then confirm this fill.',
    ko: '이 런은 주식 분할 때문에 보류 중입니다. 먼저 분할 질문에 답한 뒤(텔레그램 또는 런 페이지) 이 체결을 확정하세요.',
  },
  'confirm-err-split-answered': {
    en: 'This run already answered the split and this fill is dated before it: take the answer back on the run page, book the fill, then answer again.',
    ko: '이 런은 이미 분할에 답했고 이 체결은 분할 이전 날짜입니다. 런 페이지에서 답을 취소하고 체결을 기록한 뒤 다시 답하세요.',
  },
}
