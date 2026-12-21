/** The texts of account runs: the fills-waiting line, the late-fill warning, the routing question and its answers, the photo refusal. */
export const BROKER_CATALOG = {
  'broker-fills-waiting-one': {
    en: 'Run #{id} {ticker}: 1 {platform} fill waits in Pending',
    ko: '런 #{id} {ticker}: {platform} 체결 1건이 확인 대기 탭에서 기다립니다',
  },
  'broker-fills-waiting': {
    en: 'Run #{id} {ticker}: {n} {platform} fills wait in Pending',
    ko: '런 #{id} {ticker}: {platform} 체결 {n}건이 확인 대기 탭에서 기다립니다',
  },
  'broker-late-fill': {
    en: 'Order {orderNo} {ticker}: {platform} now shows {extra} more shares filled after the app closed it on {date}. They were not booked; book them by hand.',
    ko: '주문 {orderNo} {ticker}: 앱이 {date}에 마감한 뒤 {platform}에 {extra}주가 더 체결된 것으로 표시됩니다. 기록되지 않았으니 직접 기록해 주세요.',
  },
  'broker-route-question': {
    en: '{account}: {side} {shares} sh {ticker} @ {price}, order {orderNo}. Several runs trade {ticker}: which run are these fills for? Personal books them to no run.',
    ko: "{account}: {ticker} {shares}주 {side} @ {price}, 주문 {orderNo}. {ticker}를 거래하는 런이 여럿입니다. 이 체결은 어느 런의 것인가요? '개인'을 누르면 어느 런에도 기록하지 않습니다.",
  },
  'broker-side-buy': { en: 'bought', ko: '매수' },
  'broker-side-sell': { en: 'sold', ko: '매도' },
  'broker-route-btn-run': { en: 'Run #{id} {name}', ko: '런 #{id} {name}' },
  'broker-route-btn-personal': { en: 'Personal', ko: '개인' },
  'broker-route-to-run': {
    en: 'Order {orderNo} goes to Run #{id} {name}. Fills waiting in Pending: {n}.',
    ko: '주문 {orderNo}을(를) 런 #{id} {name}에 넣었습니다. 확인 대기 체결: {n}건.',
  },
  'broker-route-personal': {
    en: 'Order {orderNo} is Personal: it is booked to no run.',
    ko: '주문 {orderNo}은(는) 개인 거래로 두었습니다. 어느 런에도 기록하지 않습니다.',
  },
  'broker-route-already-run': {
    en: 'Order {orderNo} was already given to Run #{id} {name}.',
    ko: '주문 {orderNo}은(는) 이미 런 #{id} {name}에 넣었습니다.',
  },
  'broker-route-already-personal': {
    en: 'Order {orderNo} was already kept as Personal.',
    ko: '주문 {orderNo}은(는) 이미 개인 거래로 두었습니다.',
  },
  'broker-route-stale': {
    en: "That answer no longer fits order {orderNo}: the run is closed or no longer trades {ticker}. Answer on a run's Broker panel.",
    ko: '주문 {orderNo}에 그 답을 쓸 수 없습니다. 런이 닫혔거나 더 이상 {ticker}를 거래하지 않습니다. 런의 증권사 패널에서 답하세요.',
  },
  'broker-route-failed': {
    en: "Order {orderNo} could not be routed. Try again from a run's Broker panel.",
    ko: '주문 {orderNo}을(를) 배정하지 못했습니다. 런의 증권사 패널에서 다시 시도하세요.',
  },
  'broker-photo-refused': {
    en: 'Run #{id} gets its fills from {platform}.',
    ko: '런 #{id}은(는) {platform}에서 체결을 받습니다.',
  },
  'broker-platform-meritz': { en: 'Meritz', ko: '메리츠증권' },
} as const satisfies Record<string, { en: string; ko: string }>
