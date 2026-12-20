import type { MsgEntry } from './i18n'

/** The assumed days of an Infinite Buying run: their block in the orders message, the button under it with its answers, and the line in /status. */
export const IB_ASSUMED_CATALOG = {
  'ib-assumed-day': { en: '{date}: the fills are not booked. Assumed from the close {close}:', ko: '{date}: 체결이 기록되지 않았습니다. 종가 {close} 기준으로 가정합니다:' },
  'ib-assumed-day-none': {
    en: '{date}: the fills are not booked. At the close {close} no order is assumed filled.',
    ko: '{date}: 체결이 기록되지 않았습니다. 종가 {close} 기준으로 체결되었다고 가정하는 주문이 없습니다.',
  },
  'ib-assumed-filled': {
    en: '  filled      {side} {type} {shares} @ {price} ({kind}) → {shares} @ {fillPrice}',
    ko: '  체결  {side} {type} {shares}주 @ {price} ({kind}) → {shares}주 @ {fillPrice}',
  },
  'ib-assumed-filled-market': {
    en: '  filled      {side} {type} {shares} ({kind}) → {shares} @ {fillPrice}',
    ko: '  체결  {side} {type} {shares}주 ({kind}) → {shares}주 @ {fillPrice}',
  },
  'ib-assumed-not-filled': { en: '  not filled  {n} other orders', ko: '  미체결  그 밖의 주문 {n}건' },
  'ib-assumed-not-filled-one': { en: '  not filled  1 other order', ko: '  미체결  그 밖의 주문 1건' },
  'ib-assumed-filled-seen': {
    en: '  filled      {side} {type} {shares} @ {price} ({kind}): the price was reached in the half hour from {time} New York ({session}).',
    ko: '  체결  {side} {type} {shares}주 @ {price} ({kind}): {time}(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 ({session}).',
  },
  'ib-assumed-filled-seen-after': {
    en: '  filled      {side} {type} {shares} @ {price} ({kind}): the price was reached in the half hour from {time} New York ({session}), after the close.',
    ko: '  체결  {side} {type} {shares}주 @ {price} ({kind}): {time}(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 ({session}). 종가 이후의 시간대입니다.',
  },
  'ib-session-pre': { en: 'pre-market', ko: '프리마켓' },
  'ib-session-regular': { en: 'regular session', ko: '정규장' },
  'ib-session-post': { en: 'after hours', ko: '장 마감 후' },
  'ib-assumed-uncertain': {
    en: '  uncertain   {side} {type} {shares} @ {price} ({kind}): the stored prices do not show it reached while the order was live. If it filled, book it as a take-profit fill.',
    ko: '  불확실  {side} {type} {shares}주 @ {price} ({kind}): 저장된 가격으로는 주문이 유효한 동안 이 가격에 도달하지 않았습니다. 체결되었다면 익절 체결로 기록하세요.',
  },
  'ib-assumed-not-placed': {
    en: '  not placed  {side} {type} {shares} @ {price} ({kind}): outside the order price acceptance range',
    ko: '  내지 않음  {side} {type} {shares}주 @ {price} ({kind}): 주문가 허용 범위 밖',
  },
  'ib-assumed-booked': { en: '  booked      {kind}: you booked this one yourself', ko: '  기록됨  {kind}: 직접 기록한 체결입니다' },
  'ib-value-unknown': { en: 'unknown', ko: '알 수 없음' },
  'ib-assumed-flag-misfit': {
    en: '{date}: the books cannot carry what the close implies for that day\'s orders. Nothing is assumed; book that day\'s fills on the run page.',
    ko: '{date}: 종가에 따른 그날 주문의 체결을 장부에 담을 수 없습니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
  },
  'ib-assumed-flag-old-cycle': {
    en: '{date}: that day\'s orders were sent for a cycle that has since ended. Nothing is assumed; book that day\'s fills on the run page.',
    ko: '{date}: 그날 주문은 그 뒤에 끝난 사이클에서 보낸 것입니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
  },
  'ib-assumed-flag-no-close': {
    en: '{date}: no close is stored for that day. Nothing is assumed; book that day\'s fills on the run page.',
    ko: '{date}: 그날의 종가가 저장되어 있지 않습니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
  },
  'ib-assumed-flag-no-close-early': {
    en: '{date}: no close is stored for that day. Only its take-profit ({shares} @ {price}) is assumed filled: the price was reached in the half hour from {time} New York ({session}). Book that day\'s fills on the run page.',
    ko: '{date}: 그날의 종가가 저장되어 있지 않습니다. 익절({shares}주 @ {price})만 체결된 것으로 가정합니다: {time}(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 ({session}). 런 페이지에서 그날의 체결을 기록하세요.',
  },
  'ib-assumed-flag-bad-log': {
    en: '{date}: that day\'s sent orders cannot be read. Nothing is assumed; book that day\'s fills on the run page.',
    ko: '{date}: 그날 보낸 주문을 읽을 수 없습니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
  },
  'ib-assumed-older': {
    en: '{n} older days also wait to be settled ({from} to {to}); see the run page.',
    ko: '그 이전 {n}일({from} ~ {to})도 확정을 기다리고 있습니다. 런 페이지를 확인하세요.',
  },
  'ib-assumed-older-one': {
    en: '1 older day also waits to be settled ({from}); see the run page.',
    ko: '그 이전 1일({from})도 확정을 기다리고 있습니다. 런 페이지를 확인하세요.',
  },
  'ib-assumed-days-how': {
    en: 'These orders build on this. Settle it with the button, on the run page, or by booking the fills.',
    ko: '이 주문은 이것을 바탕으로 계산했습니다. 버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요.',
  },
  'ib-assumed-days-how-nobutton': {
    en: 'These orders build on this. Settle it on the run page, or by booking the fills.',
    ko: '이 주문은 이것을 바탕으로 계산했습니다. 런 페이지에서, 또는 체결을 기록해서 확정하세요.',
  },
  'ib-assumed-days-how-waiting': {
    en: 'Settle this with the button, on the run page, or by booking the fills.',
    ko: '버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요.',
  },
  'ib-assumed-days-how-waiting-nobutton': {
    en: 'Settle this on the run page, or by booking the fills.',
    ko: '런 페이지에서, 또는 체결을 기록해서 확정하세요.',
  },
  'ib-btn-filled-assumed': { en: 'Filled as assumed', ko: '가정대로 체결' },
  'ib-settled': { en: '{name}  {ticker} — Booked as assumed: {list}.', ko: '{name}  {ticker} — 가정대로 기록했습니다: {list}.' },
  'ib-settled-item': { en: '{date} ({n} fills)', ko: '{date} (체결 {n}건)' },
  'ib-settled-item-one': { en: '{date} (1 fill)', ko: '{date} (체결 1건)' },
  'ib-settled-item-none': { en: '{date} (nothing filled)', ko: '{date} (체결 없음)' },
  'ib-settled-left': { en: 'Left for you to book on the run page: {list}.', ko: '런 페이지에서 직접 기록하도록 남겨 둔 날: {list}.' },
  'ib-settled-nothing': {
    en: '{name}  {ticker} — Nothing is left to book as assumed up to {date}.',
    ko: '{name}  {ticker} — {date}까지 가정대로 기록할 것이 남아 있지 않습니다.',
  },
  'ib-settled-gone': { en: 'There is nothing to book as assumed any more.', ko: '가정대로 기록할 것이 더 이상 없습니다.' },
  'ib-settled-with-later': {
    en: '{name}  {ticker} — These days can only be booked together with the later assumed days. Use "Filled as assumed" under the newest orders message, or settle on the run page.',
    ko: '{name}  {ticker} — 이 날들은 그 뒤의 체결 여부를 가정하고 있는 날들과 함께여야만 기록할 수 있습니다. 가장 최근 주문 메시지 아래의 "가정대로 체결"을 누르거나 런 페이지에서 확정하세요.',
  },
  'ib-settled-flagged-first': {
    en: '{name}  {ticker} — Not booked. Some days could not be assumed, and booking the others first would change the figures. Book those days on the run page first.',
    ko: '{name}  {ticker} — 기록하지 않았습니다. 가정하지 못한 날이 있어, 다른 날을 먼저 기록하면 수치가 달라집니다. 런 페이지에서 그 날들을 먼저 기록하세요.',
  },
  'ib-closed-after': {
    en: '{name}  {ticker} was closed on {date}: nothing dated after that day can be booked.',
    ko: '{name}  {ticker} 런은 {date}에 종료되었습니다. 그 이후 날짜로는 기록할 수 없습니다.',
  },
  'ib-settle-failed': { en: 'That did not work. Settle on the run page.', ko: '처리하지 못했습니다. 런 페이지에서 확정하세요.' },
  'ib-orders-replace': { en: 'These replace the orders sent earlier today.', ko: '이 주문은 오늘 앞서 보낸 주문을 대체합니다.' },
  'ib-orders-replace-provisional': {
    en: 'The earlier orders used the last close because no pre-market price was available; these use the pre-market price.',
    ko: '앞서 보낸 주문은 프리마켓 가격이 없어 직전 종가로 계산했고, 이 주문은 프리마켓 가격으로 계산했습니다.',
  },
  'ib-status-assumed': { en: '{n} days wait to be settled on the run page.', ko: '런 페이지에서 확정을 기다리는 날이 {n}일 있습니다.' },
  'ib-status-assumed-one': { en: '1 day waits to be settled on the run page.', ko: '런 페이지에서 확정을 기다리는 날이 1일 있습니다.' },
  'ib-paused-day': {
    en: '⏸ {name}  {ticker} — paused, so no orders go out today. {n} days wait to be settled on the run page.',
    ko: '⏸ {name}  {ticker} — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정을 기다리는 날이 {n}일 있습니다.',
  },
  'ib-paused-day-one': {
    en: '⏸ {name}  {ticker} — paused, so no orders go out today. 1 day waits to be settled on the run page.',
    ko: '⏸ {name}  {ticker} — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정을 기다리는 날이 1일 있습니다.',
  },
  'ib-status-paused': { en: 'Paused: no orders go out.', ko: '일시정지: 주문을 보내지 않습니다.' },
  'ib-status-held': { en: 'Paused for a possible split: answer it on the run page.', ko: '분할 가능성으로 일시정지: 런 페이지에서 답하세요.' },
  'ib-cycle-ends-head': {
    en: '{name} ({ticker}): this ends cycle {seq} and starts the next one on {date}. It cannot be undone, and nothing of cycle {seq} can be changed afterwards.',
    ko: '{name} ({ticker}): 이 기록으로 {seq}번째 사이클이 끝나고 {date}에 다음 사이클이 시작됩니다. 되돌릴 수 없으며, 이후에는 {seq}번째 사이클의 어떤 것도 바꿀 수 없습니다.',
  },
  'ib-cycle-ends-books': {
    en: 'These days still run on assumed fills. Their assumed fills will be booked as filled:',
    ko: '다음 날들은 아직 체결을 가정하고 있습니다. 가정한 체결이 체결된 것으로 기록됩니다:',
  },
  'ib-cycle-ends-day': { en: '{date}: {fills}', ko: '{date}: {fills}' },
  'ib-cycle-ends-day-none': { en: '{date}: nothing filled', ko: '{date}: 체결 없음' },
  'ib-cycle-ends-fill': { en: '{side} {shares} sh @ {price} ({kind})', ko: '{side} {shares}주 @ {price} ({kind})' },
  'ib-cycle-ends-changed': {
    en: 'The run changed since the last warning. This is what ending the cycle books now:',
    ko: '앞선 안내 이후 런이 바뀌었습니다. 지금 사이클을 끝내면 다음과 같이 기록됩니다:',
  },
  'ib-cycle-ends-same-day': {
    en: 'Book every other fill of {date} before you confirm: once cycle {seq} has ended, no fill of {date} or earlier can be added.',
    ko: '확인하기 전에 {date}의 다른 체결을 모두 먼저 기록하세요. {seq}번째 사이클이 끝나면 {date} 또는 그 이전 날짜의 체결은 추가할 수 없습니다.',
  },
  'ib-cycle-ends-leaves': {
    en: 'Orders were sent for {dates} for cycle {seq}, which ends before then. Once it has ended, book what filled on those days with "Edit and book" on the run page.',
    ko: '{dates}에 보낸 주문은 그 전에 끝나는 {seq}번째 사이클의 주문입니다. 사이클이 끝난 뒤 런 페이지의 "수정 후 기록"으로 그날 체결된 것을 기록하세요.',
  },
  'ib-cycle-ends-ask': { en: 'Confirm to book this and end the cycle.', ko: '기록하고 사이클을 끝내려면 확인을 누르세요.' },
  'ib-cycle-end-confirm': { en: 'Confirm', ko: '확인' },
  'ib-cycle-end-cancel': { en: 'Cancel', ko: '취소' },
  'ib-cycle-end-cancelled': { en: 'Nothing was booked.', ko: '아무것도 기록하지 않았습니다.' },
  'ib-cycle-end-blocked': {
    en: '{name} ({ticker}): this would end cycle {seq}, but some of its days cannot be booked as assumed yet. Settle them on the run page first:',
    ko: '{name} ({ticker}): 이 기록으로 {seq}번째 사이클이 끝나지만, 아직 가정대로 기록할 수 없는 날이 있습니다. 먼저 런 페이지에서 이 날들을 확정하세요:',
  },
  'ib-cycle-end-why-flagged': {
    en: '{date}: could not be assumed; book it with "Edit and book"',
    ko: '{date}: 체결 여부를 가정할 수 없었습니다. "수정 후 기록"으로 기록하세요',
  },
  'ib-cycle-end-why-wait-close': { en: '{date}: its close is not counted yet', ko: '{date}: 종가가 아직 반영되지 않았습니다' },
  'ib-cycle-end-why-rows-waiting': {
    en: '{date}: screenshot rows of that day are still waiting; confirm or reject them on the run page first',
    ko: '{date}: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 런 페이지에서 확인하거나 반려하세요',
  },
  'ib-cycle-end-why-sale-before-close': {
    en: "{date}: this take-profit sale would sell the last shares and end the cycle. It can be booked once {date}'s close is stored (after about 17:00 New York). Until then the take-profit already counts as assumed filled, when the price candles show its price reached.",
    ko: '{date}: 이 익절 매도는 남은 주식을 모두 팔아 사이클을 끝냅니다. {date}의 종가가 저장된 뒤(뉴욕 시간 약 17:00 이후)에 기록할 수 있습니다. 그때까지는 가격 캔들이 익절가 도달을 보여 주면 익절이 이미 체결된 것으로 가정되어 반영됩니다.',
  },
} satisfies Record<string, MsgEntry>
