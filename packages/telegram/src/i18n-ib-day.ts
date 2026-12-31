import type { MsgEntry } from './i18n'

/** A day of an Infinite Buying run that has no orders because of the day's own data. */
export const IB_DAY_CATALOG = {
  'ib-skipped-no-price': {
    en: '{name}  {ticker} — No orders yet today ({date}): there is no price of today for this ticker.',
    ko: '{name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: 이 티커의 오늘 가격이 없습니다.',
  },
} satisfies Record<string, MsgEntry>
