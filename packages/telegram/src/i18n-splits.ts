import type { MsgEntry } from './i18n'

/** The split notice's heads for a record with nothing to refresh and for a corrected ratio, the line of the runs that assumed it, the line of the older splits and the line of the runs a split leaves out. */
export const SPLITS_CATALOG = {
  'split-recorded-head-plain': {
    en: '{ticker}: the provider reports a {num}-for-{den} split on {date}. No stored price is dated before it, so none changed.',
    ko: '{ticker}: 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 그 이전 날짜의 저장된 가격이 없어 바뀐 가격은 없습니다.',
  },
  'split-recorded-head-replaced-plain': {
    en: '{ticker}: the provider now reports a {num}-for-{den} split on {date}. It replaces the split entered by hand. No stored price is dated before it, so none changed.',
    ko: '{ticker}: 가격 제공처가 이제 {date}의 {num}대 {den} 분할을 보고합니다. 직접 입력한 분할을 대체했습니다. 그 이전 날짜의 저장된 가격이 없어 바뀐 가격은 없습니다.',
  },
  'split-amended-head': {
    en: '{ticker}: the provider now reports the split of {date} as {num}-for-{den}; it was recorded as {oldNum}-for-{oldDen}. The record and the stored prices were corrected.',
    ko: '{ticker}: 가격 제공처가 이제 {date}의 분할을 {num}대 {den}(으)로 보고합니다. 기록되어 있던 비율: {oldNum}대 {oldDen}. 기록과 저장된 가격을 바로잡았습니다.',
  },
  'split-amended-head-plain': {
    en: '{ticker}: the provider now reports the split of {date} as {num}-for-{den}; it was recorded as {oldNum}-for-{oldDen}. The record was corrected; no stored price is dated before it.',
    ko: '{ticker}: 가격 제공처가 이제 {date}의 분할을 {num}대 {den}(으)로 보고합니다. 기록되어 있던 비율: {oldNum}대 {oldDen}. 기록을 바로잡았습니다. 그 이전 날짜의 저장된 가격은 없습니다.',
  },
  'split-amended-ib': {
    en: 'IB runs that assumed the split now assume it as {num}-for-{den}, and their books change. An active run whose orders of today no longer match gets a message to cancel them; its next orders come on the next trading morning: {list}.',
    ko: '분할을 가정하던 IB 런은 이제 {num}대 {den}(으)로 가정하며 장부가 바뀝니다. 오늘 보낸 주문이 더 이상 맞지 않는 활성 런은 주문을 취소하라는 메시지를 받으며, 다음 주문은 다음 거래일 아침에 나갑니다: {list}.',
  },
  'split-recorded-older': {
    en: 'Also recorded {count} older split(s) without a notice: {list}.',
    ko: '알림 없이 기록한 이전 분할 {count}건: {list}.',
  },
  'split-recorded-none-affected': {
    en: 'No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split.',
    ko: '영향을 받는 활성 또는 일시정지 런이 없습니다. 이 종목의 런(IB는 현재 사이클)은 분할 이후에 시작했습니다.',
  },
} satisfies Record<string, MsgEntry>
