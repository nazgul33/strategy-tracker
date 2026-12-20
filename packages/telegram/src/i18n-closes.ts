import type { MsgEntry } from './i18n'

/** The lines about stored daily closes that are missing: after the 19:00 evening try, after the 07:30 check, and the one final line for a close that never comes. */
export const CLOSES_CATALOG = {
  'closes-missing-evening': {
    en: '⚠️ Closes of {date} not stored after the 19:00 New York try: {tickers}. The next trading morning\'s jobs try again.',
    ko: '⚠️ 뉴욕 시간 19:00 시도 후에도 {date} 종가를 저장하지 못했습니다: {tickers}. 다음 거래일 아침 작업에서 다시 시도합니다.',
  },
  'closes-missing-morning': {
    en: '⚠️ Closes still missing after the 07:30 New York check: {list}. The next jobs try again.',
    ko: '⚠️ 뉴욕 시간 07:30 확인 후에도 종가가 없습니다: {list}. 다음 작업에서 다시 시도합니다.',
  },
  'closes-gave-up': {
    en: '⚠️ {ticker}: no close since {date}; no more alerts until one arrives. The app keeps asking.',
    ko: '⚠️ {ticker}: {date} 이후 종가가 없습니다. 종가가 들어올 때까지 더 알리지 않으며, 조회는 계속합니다.',
  },
  'closes-gave-up-new': {
    en: '⚠️ {ticker}: no close stored since its run was created on {date}; no more alerts until one arrives. The app keeps asking.',
    ko: '⚠️ {ticker}: 런을 만든 {date} 이후 저장된 종가가 없습니다. 종가가 들어올 때까지 더 알리지 않으며, 조회는 계속합니다.',
  },
} satisfies Record<string, MsgEntry>
