import type { MsgEntry } from './i18n'

/** The texts of the split pause of every strategy. */
export const SPLIT_PAUSE_CATALOG = {
  'split-pause-line': {
    en: 'Paused: split {num} for {den}, not answered',
    ko: '일시정지: {num}대 {den} 분할, 답하지 않음',
  },
  'split-pause-line-no-ratio': { en: 'Paused: a split, not answered', ko: '일시정지: 주식 분할, 답하지 않음' },
  'split-pause-line-check': {
    en: 'Paused: split {num} for {den}, check the count and resume',
    ko: '일시정지: {num}대 {den} 분할, 수량을 확인하고 재개하세요',
  },
  'split-pause-line-check-no-ratio': { en: 'Paused: a split, check the count and resume', ko: '일시정지: 주식 분할, 수량을 확인하고 재개하세요' },
  'split-pause-already-counted': {
    en: 'The run already counts this split: {shares} shares. Check the count and resume.',
    ko: '이 런은 이미 이 분할을 반영합니다: {shares}주. 수량을 확인하고 재개하세요.',
  },
  'split-pause-one-more': {
    en: 'Your "no split" stands. One more split waits for your answer: {ticker} {num} for {den} on {day}. The run stays paused.',
    ko: '"분할 없음"은 그대로입니다. 답할 분할이 하나 더 있습니다: {ticker} {num}대 {den}, {day}. 런은 일시정지 상태입니다.',
  },
  'today-same': { en: 'Nothing changed. Place again only what you cancelled.', ko: '바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.' },
} satisfies Record<string, MsgEntry>
