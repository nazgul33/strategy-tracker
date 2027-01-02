import type { MsgEntry } from './i18n'

/** A day of an Infinite Buying run: no orders because of the day's own data, or sent orders that no longer match the books or are void. */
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
  'ib-orders-cancelled-split': {
    en: 'The orders of {date} are void after a stock split or a price move like one: cancel them at your broker.',
    ko: '{date} 주문은 주식 분할 또는 분할처럼 보이는 가격 변동으로 무효가 되었습니다. 증권사에서 주문을 취소하세요.',
  },
  'ib-orders-cancelled-pause': {
    en: 'The orders of {date} are void because you paused the run: cancel them at your broker.',
    ko: '{date} 주문은 런을 일시정지해 무효가 되었습니다. 증권사에서 주문을 취소하세요.',
  },
  'ib-day-cancelled-split': {
    en: '⚠️ {name}  {ticker} — The books changed with the stock split of {splitOn}. Cancel at your broker the orders sent today ({date}):',
    ko: '⚠️ {name}  {ticker} — {splitOn} 주식 분할로 장부가 바뀌었습니다. 오늘({date}) 보낸 주문을 증권사에서 취소하세요:',
  },
  'ib-day-cancelled-jump': {
    en: '⚠️ {name}  {ticker} — The price of today moved like a stock split. Cancel at your broker the orders sent today ({date}):',
    ko: '⚠️ {name}  {ticker} — 오늘 가격이 주식 분할처럼 움직였습니다. 오늘({date}) 보낸 주문을 증권사에서 취소하세요:',
  },
  'ib-day-cancelled-pause': {
    en: '⚠️ {name}  {ticker} — You paused this run. Cancel at your broker the orders sent today ({date}):',
    ko: '⚠️ {name}  {ticker} — 이 런을 일시정지했습니다. 오늘({date}) 보낸 주문을 증권사에서 취소하세요:',
  },
  'ib-day-cancelled-unreadable': {
    en: 'The orders cannot be read back; cancel every open order of this run sent today.',
    ko: '주문 내용을 다시 읽을 수 없습니다. 이 런이 오늘 보낸 미체결 주문을 모두 취소하세요.',
  },
  'ib-day-cancelled-filled': {
    en: 'If one of them filled already, add the fill on the run\'s page.',
    ko: '이미 체결된 주문이 있으면 런 페이지에서 체결을 추가하세요.',
  },
  'ib-day-cancelled-end': {
    en: 'These orders are not sent again. Unless a new list for today follows, the next orders come on the next trading morning.',
    ko: '이 주문은 다시 보내지 않습니다. 오늘의 새 목록이 따로 오지 않으면 다음 주문은 다음 거래일 아침에 나갑니다.',
  },
  'ib-day-cancelled-end-pause': {
    en: 'Nothing more is sent for this day, even if you resume the run today.',
    ko: '오늘 런을 다시 시작해도 이 날에는 더 이상 주문을 보내지 않습니다.',
  },
  'ib-again-head': {
    en: 'New orders for today, {ticker}, run {id}. They replace the list of {time}.',
    ko: '오늘의 새 주문입니다: {ticker}, 런 {id}. {time}에 만든 주문 목록을 대체합니다.',
  },
  'ib-again-cancel': {
    en: 'Cancel first, if they are still at the broker: {orders}.',
    ko: '증권사에 아직 남아 있으면 먼저 취소하세요: {orders}.',
  },
  'ib-again-filled': {
    en: 'If one of those has filled, do not place the new list. Book the fill, and place by hand what you still want today.',
    ko: '그중 이미 체결된 주문이 있으면 새 목록을 주문하지 마세요. 체결을 기록하고, 오늘 더 필요한 주문은 직접 넣으세요.',
  },
  'ib-again-filled-same': {
    en: 'If one of the old orders has filled, do not place the new list. Book the fill, and place by hand what you still want today.',
    ko: '이전 주문 중 이미 체결된 것이 있으면 새 목록을 주문하지 마세요. 체결을 기록하고, 오늘 더 필요한 주문은 직접 넣으세요.',
  },
  // The head of a skip line that says no list went out yet, and what stands for it on a voided day that may be fixed again.
  'ib-skipped-lead': { en: 'No orders yet today ({date}):', ko: '오늘({date}) 주문이 아직 나가지 않았습니다:' },
  'ib-again-lead': {
    en: 'The first list of today ({date}) went out and was voided. The new list waits:',
    ko: '오늘({date}) 처음 보낸 주문 목록은 무효가 되었습니다. 새 목록이 기다리는 이유:',
  },
  'ib-again-split-expected': {
    en: '{name} ({ticker}): the first list of today went out and was voided. The new list waits: the split calendar lists {ratio} for {date} and the price provider has not reported it. It goes out by itself once the provider reports the split, and at once when you dismiss the calendar entry on the run\'s page (if it is wrong), enter the split or fix shares and price there.',
    ko: '{name} ({ticker}): 오늘 처음 보낸 주문 목록은 무효가 되었습니다. 새 목록이 기다리는 이유: 분할 일정에 {date}에 {ratio} 분할이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다. 가격 제공처가 분할을 보고하면 새 목록이 자동으로 나가고, 런 페이지에서 (일정이 잘못되었다면) 그 항목을 무시하거나 분할을 입력하거나 수량과 가격을 수정하면 바로 나갑니다.',
  },
  'ib-again-no-price': {
    en: '{name}  {ticker} — The new list for today ({date}) waits for a price: there is no price of today for this ticker.',
    ko: '{name}  {ticker} — 오늘({date})의 새 주문 목록은 가격을 기다리고 있습니다: 이 티커의 오늘 가격이 없습니다.',
  },
  'ib-again-unsent': {
    en: '{name}  {ticker} — The new list for today was not sent.',
    ko: '{name}  {ticker} — 오늘의 새 주문 목록을 보내지 못했습니다.',
  },
  'ib-btn-market-open': { en: 'The market is open: {name}', ko: '시장이 열렸습니다: {name}' },
  'ib-market-open-sent': {
    en: '{name}  {ticker} — Today\'s orders were sent. If no orders message arrived, use "Resend to Telegram" on the run page.',
    ko: '{name}  {ticker} — 오늘 주문을 보냈습니다. 주문 메시지가 오지 않았다면 런 페이지의 "텔레그램으로 다시 보내기"를 누르세요.',
  },
  'ib-market-open-none': {
    en: '{name}  {ticker} — No orders could be sent. The message above or the run page says why.',
    ko: '{name}  {ticker} — 주문을 보낼 수 없었습니다. 이유는 위 메시지나 런 페이지에서 확인하세요.',
  },
  'ib-market-open-over': {
    en: 'Nothing was sent. This button no longer applies: it is of another day or the market has closed, or the run is paused or closed, or its orders of today were cancelled.',
    ko: '아무것도 보내지 않았습니다. 이 버튼은 더 이상 쓸 수 없습니다: 다른 날의 버튼이거나 장이 마감되었거나, 런이 일시정지 또는 종료되었거나, 오늘 주문이 취소되었습니다.',
  },
} satisfies Record<string, MsgEntry>
