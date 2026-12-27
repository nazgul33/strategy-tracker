/** The texts of account runs: the fills-waiting line, the late-fill warning, the routing question and its answers, the photo refusal, the reads that fail. */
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
  'broker-run-one': { en: 'run {list}', ko: '런 {list}' },
  'broker-runs': { en: 'runs {list}', ko: '런 {list}' },
  'broker-read-login': {
    en: '{account} cannot be read: login refused. Fills of {runs} are not arriving. Check the app key and secret under Settings > Accounts.',
    ko: '{account}: 읽을 수 없습니다. 로그인이 거부되었습니다. {runs}의 체결이 들어오지 않습니다. 설정 > 계좌에서 앱 키와 앱 시크릿을 확인하세요.',
  },
  'broker-read-secrets': {
    en: '{account} cannot be read: its stored credentials do not open with this BROKER_SECRET_KEY. Fills of {runs} are not arriving. Put the old key back, or enter the account number, app key and app secret again under Settings > Accounts.',
    ko: '{account}: 읽을 수 없습니다. 저장된 인증 정보를 이 BROKER_SECRET_KEY로 열 수 없습니다. {runs}의 체결이 들어오지 않습니다. 이전 키를 다시 설정하거나, 설정 > 계좌에서 계좌번호, 앱 키, 앱 시크릿을 다시 입력하세요.',
  },
  'broker-read-failing': {
    en: '{account} has not been read since {at} New York: {reason}. Fills of {runs} are not arriving. The app keeps trying.',
    ko: '{account}: 뉴욕 시간 {at} 이후로 읽지 못하고 있습니다. {reason}. {runs}의 체결이 들어오지 않습니다. 앱이 계속 시도합니다.',
  },
  'broker-read-failing-never': {
    en: '{account} cannot be read: {reason}. Fills of {runs} are not arriving. The app keeps trying.',
    ko: '{account}: 읽을 수 없습니다. {reason}. {runs}의 체결이 들어오지 않습니다. 앱이 계속 시도합니다.',
  },
  'broker-read-unreachable': { en: '{platform} does not answer', ko: '{platform}에서 응답이 없습니다' },
  'broker-read-refused': {
    en: '{platform} refuses the read (Test connection under Settings > Accounts may show why)',
    ko: '{platform}에서 조회를 거부합니다(설정 > 계좌의 연결 테스트에 이유가 나올 수 있습니다)',
  },
  'broker-read-parse': { en: '{platform} answers in an unexpected form', ko: '{platform}에서 예상하지 못한 형식으로 응답합니다' },
  'broker-read-error': { en: 'the app failed on it (see the server log)', ko: '앱에서 오류가 났습니다(서버 로그를 확인하세요)' },
  'broker-read-still': { en: 'Still failing: {text}', ko: '계속 실패하고 있습니다. {text}' },
  'broker-read-again': {
    en: '{account} can be read again. Orders since {from} were read; check Pending.',
    ko: '{account}: 다시 읽을 수 있습니다. {from} 이후의 주문을 읽었습니다. 확인 대기 탭을 확인하세요.',
  },
  'broker-read-gap': {
    en: '{account}: orders from {from} to {to} may be missing, they are too old to be read now. Compare the fills of {runs} on those days with {platform} and enter by hand what is missing.',
    ko: '{account}: {from}부터 {to}까지의 주문은 너무 오래되어 지금은 읽을 수 없으므로 빠졌을 수 있습니다. 그 기간의 {runs} 체결을 {platform}의 체결 내역과 대조해, 빠진 것은 직접 입력하세요.',
  },
  'broker-key-missing': {
    en: 'Broker accounts are off: BROKER_SECRET_KEY is not set on the server. Fills of {runs} are not arriving.',
    ko: '증권사 계좌가 꺼져 있습니다. 서버에 BROKER_SECRET_KEY가 설정되어 있지 않습니다. {runs}의 체결이 들어오지 않습니다.',
  },
} as const satisfies Record<string, { en: string; ko: string }>
