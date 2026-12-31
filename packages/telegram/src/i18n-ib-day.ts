import type { MsgEntry } from './i18n'

/** A day of an Infinite Buying run: no orders because of the day's own data, or sent orders that no longer match the books. */
export const IB_DAY_CATALOG = {
  'ib-skipped-no-price': {
    en: '{name}  {ticker} — No orders yet today ({date}): there is no price of today for this ticker.',
    ko: '{name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: 이 티커의 오늘 가격이 없습니다.',
  },
  'ib-books-changed': {
    en: '{name}  {ticker} — The orders sent today ({date}) no longer match the books. They stay as sent, nothing is sent again; changes apply from the next trading morning. Check them at your broker.',
    ko: '{name}  {ticker} — 오늘({date}) 보낸 주문이 더 이상 장부와 맞지 않습니다. 주문은 보낸 그대로 두고 다시 보내지 않습니다. 변경 사항은 다음 거래일 아침부터 반영됩니다. 증권사에서 주문을 확인하세요.',
  },
  'ib-books-changed-ended': {
    en: 'The cycle now looks finished: the orders sent today belong to a finished cycle.',
    ko: '이제 사이클이 끝난 것으로 보입니다: 오늘 보낸 주문은 끝난 사이클에 속합니다.',
  },
} satisfies Record<string, MsgEntry>
