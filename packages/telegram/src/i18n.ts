export type Lang = 'en' | 'ko'

import { CLOSES_CATALOG } from './i18n-closes'
import { IB_CATALOG } from './i18n-ib'
import { IB_ASSUMED_CATALOG } from './i18n-ib-assumed'
import { IB_CAPTURE_CATALOG } from './i18n-ib-capture'
import { IB_TAKE_PROFIT_CATALOG } from './i18n-ib-take-profit'
import { PRICE_BARS_CATALOG } from './i18n-price-bars'
import { SPLIT_CALENDAR_CATALOG } from './i18n-split-calendar'
import { SPLIT_HOLD_CATALOG } from './i18n-split-holds'
import { SPLITS_CATALOG } from './i18n-splits'

export interface MsgEntry { en: string; ko: string }
// Notice codes (from computeOrders + day pipeline) covered here:
//   no-bucket-available, shares-zero (params.price), sell-capped (params.price), unconfirmed (params.count, params.date).
// Plus digest/bot chrome: header, trade-date, skip, age, age-forced, closed, reminder, start, help.
export const CATALOG: Record<string, MsgEntry> = {
  'no-bucket-available': { en: 'no bucket available', ko: '사용 가능한 버킷 없음' },
  'shares-zero': { en: 'shares zero', ko: '주식 수 0' },
  'sell-capped': { en: 'sell capped (price {price})', ko: '매도 상한 (가격 {price})' },
  'unconfirmed': { en: '⚠️ Unconfirmed orders from {date}: {count}', ko: '⚠️ {date} 미확인 주문 {count}건' },
  'header': { en: '{name}  {ticker}', ko: '{name}  {ticker}' },
  'trade-date': { en: 'Trade date: {date}  Last close: {price} ({lastDate})', ko: '거래일: {date}  최근 종가: {price} ({lastDate})' },
  'skip': { en: 'SKIP', ko: '건너뜀' },
  'age': { en: 'age {n}', ko: '{n}일 경과' },
  'age-forced': { en: 'age {n} — forced exit', ko: '{n}일 경과 — 강제 청산' },
  'closed': { en: 'Market closed', ko: '시장 휴장' },
  'closed-named': { en: 'Market closed ({name})', ko: '시장 휴장 ({name})' },
  'reminder': { en: '16:05 fill capture reminder', ko: '16:05 체결 캡처 알림' },
  'start': { en: 'ok', ko: 'ok' },
  'help': { en: 'help', ko: 'help' },
  'december-nudge-missing': { en: 'December: the app\'s NYSE calendar has no {year}. Add {year} to packages/calendar/src/nyse-data.ts and redeploy before January 1.', ko: '12월입니다: 앱의 NYSE 캘린더에 다음 해 데이터가 없습니다 ({year}). packages/calendar/src/nyse-data.ts에 추가하고 1월 1일 전에 다시 배포하세요.' },
  'calendar-uncovered': { en: '⚠️ The app\'s NYSE calendar has no {year}: every weekday counts as a trading day and holidays are missed (the outside calendar check still stops orders on a day it says is closed). Add {year} to packages/calendar/src/nyse-data.ts and redeploy.', ko: '⚠️ 앱의 NYSE 캘린더에 올해 데이터가 없습니다 ({year}): 모든 평일을 거래일로 보므로 휴장일을 놓칩니다 (외부 캘린더 확인이 휴장이라고 하는 날에는 주문을 멈춥니다). packages/calendar/src/nyse-data.ts에 추가하고 다시 배포하세요.' },
  'ib-market-closed': { en: '⚠️ The outside calendar says the market is closed today ({date}), but the app\'s calendar says it is open. No Infinite Buying orders were sent. If the market is open, use "Resend to Telegram" on each run\'s page. If it is closed, add {date} to the app\'s calendar and redeploy before the next 04:30 New York, or the next trading day\'s orders wait for this day\'s close.', ko: '⚠️ 외부 캘린더는 오늘({date}) 휴장이라고 하지만 앱 캘린더는 개장일로 봅니다. 무한매수 주문을 보내지 않았습니다. 개장일이라면 각 런 페이지에서 "텔레그램으로 다시 보내기"를 누르세요. 휴장이라면 다음 뉴욕 시간 04:30 전에 앱 캘린더에 이 날짜를 추가하고 다시 배포하세요. 그렇지 않으면 다음 거래일 주문이 이날 종가를 기다립니다.' },
  'warn-conflict': { en: 'Calendar conflict — local and remote calendars disagree. No orders today, please check manually', ko: '캘린더 불일치 — 로컬·원격 캘린더가 엇갈립니다. 오늘 주문을 내지 말고 확인해 주세요' },
  'warn-data-error': { en: 'Market data error — run #{id} {ticker}: last close unavailable or stale. Today\'s orders for this run could not be computed.', ko: '시세 데이터 오류 — 런 #{id} {ticker}: 최근 종가를 가져올 수 없습니다. 오늘 런의 주문을 계산할 수 없습니다.' },
  'warn-pipeline-error': { en: 'Morning pipeline error — the pipeline stopped before any run was planned. Check the server log, then run the morning pipeline again.', ko: '아침 파이프라인 오류 — 런을 하나도 계획하지 못하고 중단되었습니다. 서버 로그를 확인한 뒤 아침 파이프라인을 다시 실행하세요.' },
  'warn-run-error': { en: 'Morning pipeline error — run #{id} {ticker}: today\'s orders could not be planned. Check this run\'s Orders tab in the web app; if today\'s orders are missing, run the morning pipeline again.', ko: '아침 파이프라인 오류 — 런 #{id} {ticker}: 오늘 주문을 계획하지 못했습니다. 웹 앱에서 이 런의 주문 탭을 확인하고, 오늘 주문이 없으면 아침 파이프라인을 다시 실행하세요.' },
  'run-already-planned': { en: 'ℹ️ Run #{id} {ticker}: today\'s orders were already planned, so this run was not planned again.', ko: 'ℹ️ 런 #{id} {ticker}: 오늘 주문이 이미 계획되어 있어 다시 계획하지 않았습니다.' },
  'capture-booked': { en: 'Booked {ticker} {side} {shares} sh @ ${price} on {date} — confirm?', ko: '{ticker} {side} {shares}주 @ ${price} ({date}) 기록 — 확인하시겠습니까?' },
  'booked': { en: 'Booked {ticker} {side} {shares} sh @ ${price} on {date} into bucket {bucket}', ko: '{ticker} {side} {shares}주 @ ${price} ({date})을(를) 버킷 {bucket}에 기록했습니다' },
  'booked-no-bucket': { en: 'Booked {ticker} {side} {shares} sh @ ${price} on {date}', ko: '{ticker} {side} {shares}주 @ ${price} ({date})을(를) 기록했습니다' },
  'rejected-line': { en: 'Rejected — fill discarded.', ko: '반려됨 — 체결이 폐기되었습니다.' },
  'duplicate-capture': { en: 'Duplicate capture — all fills already booked or pending, or a correction is waiting in Pending.', ko: '중복 스냅샷 — 모든 체결이 이미 기록되었거나 대기 중이거나, 수정 제안이 \'확인 대기\'에 있습니다.' },
  'capture-conflicts-head': { en: 'Conflicts — these were not booked:', ko: '충돌 — 아래 체결은 기록되지 않았습니다:' },
  'capture-conflict': { en: '⚠️ Conflict: {side} {shares} {ticker} on {date} — extracted ${extracted}, booked fill #{id} has ${dupPrice}. Correction listed in Pending.', ko: '⚠️ 충돌: {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 기록된 체결 #{id} 가격 ${dupPrice}. 수정 제안은 \'확인 대기\'에서 처리하세요.' },
  'capture-conflict-dismissed': { en: 'ℹ️ {side} {shares} {ticker} on {date} — extracted ${extracted}, booked fill #{id} has ${dupPrice}. You dismissed this correction before; not listed again.', ko: 'ℹ️ {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 기록된 체결 #{id} 가격 ${dupPrice}. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다.' },
  'capture-conflict-gone': { en: '⚠️ {side} {shares} {ticker} on {date} — extracted ${extracted}, but booked fill #{id} no longer exists. Nothing to correct.', ko: '⚠️ {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 기록된 체결 #{id}이(가) 더 이상 없습니다. 수정할 항목이 없습니다.' },
  'capture-conflict-pending': { en: '⚠️ Conflict: {side} {shares} {ticker} on {date} — extracted ${extracted}, but pending row #{id} has ${dupPrice}. Resolve that row first.', ko: '⚠️ 충돌: {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 대기 중 행 #{id} 가격 ${dupPrice}. 먼저 해당 행을 처리하세요.' },
  'capture-booked-earlier': { en: 'ℹ️ Fills from this image were already confirmed earlier — the rows below may be duplicates. Check before confirming.', ko: 'ℹ️ 이 이미지의 체결은 이전에 이미 확인되었습니다 — 아래 항목은 중복일 수 있으니 살펴본 뒤 확인하세요.' },
  'capture-date-substituted': { en: '⚠️ No usable trade date was read from the screenshot, so the capture date {date} was used. Check the date and confirm this fill in the web app\'s Pending view.', ko: '⚠️ 스크린샷에서 사용할 수 있는 거래일을 읽지 못해 캡처한 날짜 {date}을(를) 사용했습니다. 웹 앱의 \'확인 대기\'에서 날짜를 확인한 뒤 이 체결을 확인하세요.' },
  'capture-date-after-today': { en: '⚠️ The trade date read from the screenshot ({date}) is after today. Fix the date and confirm this fill in the web app\'s Pending view.', ko: '⚠️ 스크린샷에서 읽은 거래일({date})이 미래 날짜입니다. 웹 앱의 \'확인 대기\'에서 날짜를 수정한 뒤 이 체결을 확인하세요.' },
  'capture-needs-bucket': { en: '⚠️ The tracker cannot tell which bucket sold this. Choose the bucket and confirm this fill in the web app\'s Pending view.', ko: '⚠️ 이 매도가 어느 버킷의 것인지 알 수 없습니다. 웹 앱의 \'확인 대기\'에서 버킷을 선택한 뒤 이 체결을 확인하세요.' },
  'capture-buys-several': { en: 'ℹ️ Several buys came in this capture. Confirm them in the web app\'s Pending view and choose the bucket: Automatic adds a buy to the bucket bought the same day, or pick "Add to bucket N".', ko: 'ℹ️ 이 스냅샷에 매수 체결이 여러 건 있습니다. 웹 앱의 \'확인 대기\'에서 버킷을 골라 확인하세요: 자동 선택은 같은 날 매수한 버킷에 합치며, "버킷 N에 추가"를 직접 고를 수도 있습니다.' },
  'capture-bad-extract-http': { en: 'The vision service did not accept the request.', ko: '비전 서비스가 요청을 받아들이지 않았습니다.' },
  'capture-bad-extract-incompatible': { en: 'The vision service answered, but not as an OpenAI-compatible API.', ko: '비전 서비스가 응답했지만 OpenAI 호환 API 형식이 아닙니다.' },
  'capture-bad-extract-unparseable': { en: 'The vision model answered, but not in a form the tracker understands — {detail}. Try again; if it keeps happening, check the vision model.', ko: '비전 모델이 응답했지만 트래커가 이해할 수 있는 형식이 아닙니다 — {detail}. 다시 시도하고, 계속 반복되면 비전 모델을 확인하세요.' },
  'capture-bad-extract-empty': { en: 'No fills were found in this image. Check that it shows the fills list, or book the fill manually.', ko: '이 이미지에서 체결을 찾지 못했습니다. 체결 내역 화면인지 확인하거나 체결을 직접 기록하세요.' },
  'capture-vision-in-use': { en: 'In use: model {model} ({modelSource}), URL {baseUrl} ({baseUrlSource}), key ({keySource}).', ko: '사용 중: 모델 {model} ({modelSource}), URL {baseUrl} ({baseUrlSource}), 키 ({keySource}).' },
  'capture-vision-setup-advice': { en: 'This is a vision setup problem, not the screenshot. A URL or model changed in Settings applies after a server restart.', ko: '스크린샷 문제가 아니라 비전 설정 문제입니다. 설정에서 바꾼 URL이나 모델은 서버를 다시 시작해야 적용됩니다.' },
  'capture-vision-incompatible-advice': { en: 'Make sure the configured vision API is OpenAI-compatible. A URL or model changed in Settings applies after a server restart.', ko: '설정된 비전 API가 OpenAI 호환인지 확인하세요. 설정에서 바꾼 URL이나 모델은 서버를 다시 시작해야 적용됩니다.' },
  'capture-vision-timeout': { en: 'Vision took too long to answer — nothing was taken in. Send the screenshot again.', ko: '비전 응답이 너무 오래 걸려 아무것도 반영하지 않았습니다. 스크린샷을 다시 보내 주세요.' },
  'capture-vision-original-error': { en: 'Original error: {detail}', ko: '원본 오류: {detail}' },
  'vision-source-settings': { en: 'Settings', ko: '설정' },
  'vision-source-env': { en: 'env', ko: '환경변수' },
  'vision-source-none': { en: 'not set', ko: 'API Key 없음' },
  'capture-no-run': { en: 'No active {strategy} run for {ticker} — use /capture <runId> to pick one.', ko: '{ticker}에 대한 {strategy} 활성 런이 없습니다 — /capture <runId>로 선택하세요.' },
  'capture-ambiguous': { en: 'Multiple active {strategy} runs for {ticker} — use /capture <runId>.', ko: '{ticker}에 {strategy} 활성 런이 여러 개 있습니다 — /capture <runId>를 사용하세요.' },
  'capture-pin-skipped': { en: 'Ignored {tickers} — not the ticker of run #{id}.', ko: '{tickers}은(는) 런 #{id}의 종목이 아니므로 무시했습니다.' },
  'capture-pin-nomatch': { en: 'No {ticker} fills in this image — run #{id} unchanged.', ko: '이 이미지에서 {ticker} 체결을 찾지 못했습니다 — 런 #{id}는 그대로입니다.' },
  'capture-choice-question': { en: 'Which strategy is this screenshot for?', ko: '이 스크린샷은 어느 전략의 것인가요?' },
  'capture-choice-mr': { en: 'Mean reversion', ko: '평균 회귀' },
  'capture-choice-vr': { en: 'VR', ko: 'VR' },
  'capture-choice-ib': { en: 'IB', ko: 'IB' },
  'capture-choice-cancel': { en: 'Cancel', ko: '취소' },
  'capture-choice-cancelled': { en: 'Screenshot discarded.', ko: '스크린샷을 버렸습니다.' },
  'capture-queued': { en: 'Screenshot queued. It will be asked about after the one before it.', ko: '스크린샷을 대기열에 넣었습니다. 앞선 스크린샷의 질문이 끝나면 이어서 묻겠습니다.' },
  'capture-choice-first': { en: 'Choose a strategy for the screenshot first.', ko: '먼저 스크린샷의 전략을 선택하세요.' },
  'capture-choice-expired': {
    en: 'This question has expired (questions are kept for 24 hours). Send the screenshot again.',
    ko: '이 질문은 만료되었습니다 (질문은 24시간 동안 보관됩니다). 스크린샷을 다시 보내세요.',
  },
  'capture-expired': {
    en: 'Screenshots that expired before a strategy was chosen: {n} (they are kept for 24 hours). Send them again.',
    ko: '전략을 선택하기 전에 만료된 스크린샷: {n}건 (스크린샷은 24시간 동안 보관됩니다). 다시 보내세요.',
  },
  'capture-choice-answered': { en: 'This question was already answered — nothing more was taken in. If no reply followed your first answer, send the screenshot again.', ko: '이미 답한 질문입니다 — 추가로 받아들인 것은 없습니다. 첫 답변 뒤에 회신이 오지 않았다면 스크린샷을 다시 보내 주세요.' },
  'capture-choice-park-failed': {
    en: 'Could not save this screenshot. Send it from the web app instead.',
    ko: '이 스크린샷을 저장하지 못했습니다. 대신 웹 앱에서 보내세요.',
  },
  'capture-run-label': { en: 'run #{id}', ko: '런 #{id}' },
  'capture-choice-failed': {
    en: 'Could not take in this screenshot for {strategy}. Send the screenshot again.',
    ko: '이 스크린샷을 {strategy}에 받아들이지 못했습니다. 스크린샷을 다시 보내세요.',
  },
  'capture-choice-reply-failed': {
    en: 'The screenshot was taken in for {strategy}, but the reply could not be sent. Check the pending fills in the web app.',
    ko: '스크린샷을 {strategy}에 받아들였지만 답장을 보내지 못했습니다. 웹 앱에서 확인 대기 중인 체결을 확인하세요.',
  },
  'photo-download-failed': {
    en: 'Could not download this screenshot from Telegram. Send it again.',
    ko: '텔레그램에서 이 스크린샷을 내려받지 못했습니다. 스크린샷을 다시 보내세요.',
  },
  'photo-as-file': {
    en: 'Send the screenshot as a photo, not as a file.',
    ko: '스크린샷은 파일이 아니라 사진으로 보내세요.',
  },
  'capture-choice-read-failed': {
    en: 'Could not read the question. Press the button again, or send the screenshot again.',
    ko: '질문을 읽지 못했습니다. 버튼을 다시 누르거나 스크린샷을 다시 보내세요.',
  },
  'vr-capture-waiting': {
    en: 'VR run #{id} {ticker}: fills waiting: {n}. Confirm on the run\'s Pending tab in the web app.',
    ko: 'VR 런 #{id} {ticker}: 체결 {n}건이 확인을 기다립니다. 웹 앱의 런 페이지 \'확인 대기\' 탭에서 확인하세요.',
  },
  'vr-capture-dropped': {
    en: 'Dropped as already booked, waiting or rejected: {n}.',
    ko: '이미 기록되었거나 확인 대기 중이거나 반려된 체결 {n}건은 제외했습니다.',
  },
  'vr-capture-possible-dup': {
    en: 'Marked as possible duplicates: {n}. Check them before confirming.',
    ko: '{n}건은 중복일 수 있어 표시해 두었습니다 — 확인하기 전에 살펴보세요.',
  },
  'vr-capture-none': {
    en: 'VR run #{id} {ticker}: nothing new to confirm. Fills in this screenshot already booked, waiting or rejected: {n}.',
    ko: 'VR 런 #{id} {ticker}: 새로 확인할 체결이 없습니다. 이 스크린샷의 체결 {n}건은 이미 기록되었거나 확인 대기 중이거나 반려되었습니다.',
  },
  'vr-capture-duplicate': {
    en: 'VR run #{id} {ticker}: this screenshot was already taken in for this run. Nothing was added.',
    ko: 'VR 런 #{id} {ticker}: 이 스크린샷은 이 런에 이미 받아 두었습니다. 추가된 체결은 없습니다.',
  },
  'confirm-err-ticker-mismatch': { en: 'Ticker does not match the run — tap No to reject this fill, then re-capture.', ko: '티커가 런과 일치하지 않습니다 — \'No\'를 눌러 이 체결을 반려하고 다시 캡처하세요.' },
  'confirm-err-already-handled': { en: 'Already handled — this fill was already confirmed or rejected.', ko: '이미 처리되었습니다 — 이 체결은 이미 확인되었거나 반려되었습니다.' },
  'confirm-err-no-empty-bucket': { en: 'No empty bucket left in this run — free one up before confirming.', ko: '이 런에 빈 버킷이 없습니다 — 확인하기 전에 버킷을 비우세요.' },
  'confirm-err-no-bucket-for-sell': { en: 'No held bucket can cover this sell — check the share count.', ko: '이 매도를 처리할 수 있는 보유 버킷이 없습니다 — 수량을 확인하세요.' },
  'confirm-err-too-many-shares': { en: 'More shares than the position holds.', ko: '보유 수량을 초과합니다.' },
  'confirm-err-invalid-shares': { en: 'Invalid share count.', ko: '유효하지 않은 수량입니다.' },
  'confirm-err-invalid-side': { en: 'Invalid side — use buy or sell.', ko: '유효하지 않은 매매 구분입니다 — buy 또는 sell을 사용하세요.' },
  'confirm-err-invalid-fee': { en: 'Invalid fee — use a whole number of cents, 0 or more.', ko: '유효하지 않은 수수료입니다 — 0 이상의 정수(센트)를 사용하세요.' },
  'confirm-err-bucket-not-held': { en: 'The matched bucket is not currently held — check the side and the share count.', ko: '매칭된 버킷이 현재 보유 중이 아닙니다 — 매매 구분과 수량을 확인하세요.' },
  'confirm-err-bucket-not-found': { en: 'That bucket no longer exists on this run; book it from the web Pending view.', ko: '이 런에 해당 버킷이 더 이상 없습니다. 웹의 대기 목록에서 처리하세요.' },
  'confirm-err-bucket-not-mergeable': { en: 'That bucket cannot take another buy: it is partly sold or set to force-sell.', ko: '이 버킷에는 매수를 추가할 수 없습니다: 일부 매도되었거나 강제 매도 상태입니다.' },
  'confirm-err-fill-date-in-future': { en: 'The trade date is after today — fix the date in the web app\'s Pending view.', ko: '체결 날짜가 미래 날짜입니다 — 웹 앱의 \'확인 대기\'에서 날짜를 수정하세요.' },
  'confirm-err-choose-bucket': { en: 'The tracker cannot tell which bucket sold this — choose the bucket in the web app\'s Pending view.', ko: '이 매도가 어느 버킷의 것인지 알 수 없습니다 — 웹 앱의 \'확인 대기\'에서 버킷을 선택하세요.' },
  'confirm-err-run-closed': { en: 'This run is closed: its fills can no longer be booked. Tap No to reject this fill.', ko: '이 런은 종료되어 체결을 더 이상 기록할 수 없습니다. \'No\'를 눌러 이 체결을 반려하세요.' },
  'confirm-err-unknown': { en: 'Could not confirm this fill ({code}).', ko: '이 체결을 확인할 수 없습니다 ({code}).' },
  'capture-run-closed': { en: 'Run #{id} {ticker} is closed: this screenshot was not read and nothing was added.', ko: '런 #{id} {ticker}은(는) 종료되어 이 스크린샷을 읽지 않았고 추가된 것은 없습니다.' },
  'unknown-run': { en: 'No run with id {id}.', ko: 'id {id}인 런이 없습니다.' },
  'no-runs': { en: 'No runs yet — start one from the web app.', ko: '아직 런이 없습니다 — 웹 앱에서 시작하세요.' },
  'status-run-line': { en: 'Run #{id} {ticker}', ko: '런 #{id} {ticker}' },
  'status-cash': { en: 'Cash: ${amount}', ko: '현금: ${amount}' },
  'no-orders': { en: 'No orders due on {date}.', ko: '{date}에 만료된 주문이 없습니다.' },
  'orders-line': { en: '#{id} {kind} {shares} sh @ ${price}', ko: '#{id} {kind} {shares}주 @ ${price}' },
  'orders-run-missing': { en: 'run #{id}', ko: '런 #{id}' },
  'bucket-idle': { en: 'Bucket {index}: idle', ko: '버킷 {index}: 유휴' },
  'bucket-held': { en: 'Bucket {index}: held {shares} sh @ ${price}', ko: '버킷 {index}: {shares}주 보유 @ ${price}' },
  'bucket-force-sell': { en: 'Bucket {index}: FORCE SELL {shares} sh @ ${price}', ko: '버킷 {index}: 강제 매도 {shares}주 @ ${price}' },
  'vision-not-configured': { en: 'Vision is not configured — set VISION_BASE_URL and VISION_MODEL.', ko: '비전 설정이 없습니다 — VISION_BASE_URL과 VISION_MODEL을 설정하세요.' },
  'run-closed-orders-cancelled': { en: '🚫 Run #{id} {ticker} closed. Open orders cancelled here: {count}. Cancel any still live at your broker.', ko: '🚫 런 #{id} {ticker} 종료. 여기서 취소한 미체결 주문: {count}건. 증권사에 아직 남아 있는 주문도 취소하세요.' },
  'order-cancelled': { en: '🚫 Cancelled: {kind} bucket {bucket} — {reason} ({price})', ko: '🚫 취소: {kind} 버킷 {bucket} — {reason} ({price})' },
  'sibling-cancelled': { en: '⚠️ Run #{id} {ticker}: cancel bucket {bucket} {leg} (${limit}) at your broker — the other leg already filled, so this order is no longer needed.', ko: '⚠️ 런 #{id} {ticker}: 증권사에서 버킷 {bucket} {leg} (${limit}) 주문을 취소하세요 — 반대편 주문이 이미 체결되어 이 주문은 더 이상 필요하지 않습니다.' },
  'sibling-cancelled-market': { en: '⚠️ Run #{id} {ticker}: cancel bucket {bucket} {leg} at your broker — the other leg already filled, so this order is no longer needed.', ko: '⚠️ 런 #{id} {ticker}: 증권사에서 버킷 {bucket} {leg} 주문을 취소하세요 — 반대편 주문이 이미 체결되어 이 주문은 더 이상 필요하지 않습니다.' },
  'buy-removed-cancelled': { en: '⚠️ Run #{id} {ticker}: cancel bucket {bucket} {leg} (${limit}) at your broker — the buy it was placed for was deleted, so this order is no longer needed.', ko: '⚠️ 런 #{id} {ticker}: 증권사에서 버킷 {bucket} {leg} (${limit}) 주문을 취소하세요 — 이 주문의 근거였던 매수 체결이 삭제되어 더 이상 필요하지 않습니다.' },
  'buy-removed-cancelled-market': { en: '⚠️ Run #{id} {ticker}: cancel bucket {bucket} {leg} at your broker — the buy it was placed for was deleted, so this order is no longer needed.', ko: '⚠️ 런 #{id} {ticker}: 증권사에서 버킷 {bucket} {leg} 주문을 취소하세요 — 이 주문의 근거였던 매수 체결이 삭제되어 더 이상 필요하지 않습니다.' },
  'leg-sell_loc': { en: 'target', ko: '목표가 매도' },
  'leg-stop_sell': { en: 'stop', ko: '손절 매도' },
  'leg-market_sell': { en: 'market sell', ko: '시장가 매도' },
  'sell-attributed-alt': { en: 'bucket {bucket} {leg} (${limit}, ${distance} away)', ko: '버킷 {bucket} {leg} (${limit}, ${distance} 차이)' },
  'sell-attributed-alt-order-price': { en: 'bucket {bucket} {leg} (${limit}, ${distance} from the order price)', ko: '버킷 {bucket} {leg} (${limit}, 주문단가와 ${distance} 차이)' },
  'sell-attributed-alt-limit': { en: 'bucket {bucket} {leg} (${limit}, {legShares} sh)', ko: '버킷 {bucket} {leg} (${limit}, {legShares}주)' },
  'sell-attributed-alt-market': { en: 'bucket {bucket} {leg}', ko: '버킷 {bucket} {leg}' },
  'sell-attributed-alt-market-shares': { en: 'bucket {bucket} {leg} ({legShares} sh)', ko: '버킷 {bucket} {leg} ({legShares}주)' },
  'sell-attributed': {
    en: 'ℹ️ Run #{id} {ticker}: sell {shares} sh @ ${price} was booked to {chosen}. Also possible: {alts}. {why}',
    ko: 'ℹ️ 런 #{id} {ticker}: 매도 {shares}주 @ ${price} 체결을 {chosen}에 기록했습니다. 다른 후보: {alts}. {why}',
  },
  'sell-attributed-why-order-price': {
    en: 'More than one order of this type could have filled; the one whose limit is nearest the order price on the screenshot (${orderPrice}) was chosen.',
    ko: '체결된 주문으로 볼 수 있는 이 유형의 주문이 둘 이상입니다. 스크린샷의 주문단가(${orderPrice})에 지정가가 가장 가까운 주문을 선택했습니다.',
  },
  'sell-attributed-why-ordered-shares': {
    en: 'More than one order of this type could have filled; the one placed for the ordered quantity on the screenshot ({orderedShares} sh) was chosen.',
    ko: '체결된 주문으로 볼 수 있는 이 유형의 주문이 둘 이상입니다. 스크린샷의 주문수량({orderedShares}주)으로 낸 주문을 선택했습니다.',
  },
  'sell-attributed-why-shares': {
    en: 'More than one order of this type could have filled; the bucket holding exactly {shares} shares was chosen.',
    ko: '체결된 주문으로 볼 수 있는 이 유형의 주문이 둘 이상입니다. 정확히 {shares}주를 보유한 버킷을 선택했습니다.',
  },
  'sell-attributed-why-price': {
    en: 'More than one order of this type could have filled; the one whose price is nearest the fill price was chosen.',
    ko: '체결된 주문으로 볼 수 있는 이 유형의 주문이 둘 이상입니다. 가격이 체결가에 가장 가까운 주문을 선택했습니다.',
  },
  'sell-attributed-why-older': {
    en: 'More than one order of this type could have filled and nothing else told them apart; the bucket bought earliest was chosen.',
    ko: '체결된 주문으로 볼 수 있는 이 유형의 주문이 둘 이상이고 다른 단서로는 구분할 수 없어, 가장 먼저 매수한 버킷을 선택했습니다.',
  },
  'cut-loss-immediate': { en: '⚠️ {n} stop trigger(s) already at or above the last close — the stop may fire as soon as it is placed', ko: '⚠️ 손절 발동가 {n}건이 이미 최근 종가 이상입니다 — 주문하자마자 체결될 수 있습니다' },
  'stop-verb': { en: 'Sell', ko: '매도' },
  'stop-label': { en: 'trigger', ko: '발동가' },
  'reason-broker-filled': { en: 'filled elsewhere at broker', ko: '증권사에서 별도 체결' },
  'reason-strategy-change': { en: 'strategy change', ko: '전략 변경' },
  'reason-stale-price': { en: 'price no longer valid', ko: '가격 무효화' },
  'reason-other': { en: 'other', ko: '기타' },
  'vr-cycle-head': { en: '{name}  {ticker} — VR cycle {seq}: {start} to {end}', ko: '{name}  {ticker} — VR {seq}번째 사이클: {start} ~ {end}' },
  'vr-last-close': { en: 'Last close: {price} ({date})', ko: '최근 종가: {price} ({date})' },
  'vr-target': { en: 'V: {v}  Band: {min} – {max}', ko: 'V: {v}  밴드: {min} – {max}' },
  'vr-books': { en: 'Shares: {shares}  Pool: {pool}  Buy budget: {budget}', ko: '보유: {shares}주  Pool: {pool}  매수 예산: {budget}' },
  'vr-deposit': { en: 'Deposit booked for this cycle: {amount}', ko: '이번 사이클 입금 기록: {amount}' },
  'vr-withdraw': { en: 'Withdrawal booked for this cycle: {amount}', ko: '이번 사이클 출금 기록: {amount}' },
  'vr-v-kept': { en: 'V kept from the last cycle: the formula gave zero or less.', ko: '계산 결과가 0 이하여서 V를 지난 사이클 값으로 유지했습니다.' },
  'vr-side-buy': { en: 'Buy {count} rungs, {shares} sh each:', ko: '매수 {count}단계, 단계당 {shares}주:' },
  'vr-side-sell': { en: 'Sell {count} rungs, {shares} sh each:', ko: '매도 {count}단계, 단계당 {shares}주:' },
  'vr-side-buy-mixed': { en: 'Buy {count} rungs:', ko: '매수 {count}단계:' },
  'vr-side-sell-mixed': { en: 'Sell {count} rungs:', ko: '매도 {count}단계:' },
  'vr-rung': { en: '{shares} sh @ {price}', ko: '{shares}주 @ {price}' },
  'vr-side-buy-none': { en: 'Buy: no rungs (the budget or the Pool is too small).', ko: '매수: 단계 없음 (예산이나 Pool이 부족합니다).' },
  'vr-side-sell-none': { en: 'Sell: no rungs (too few shares).', ko: '매도: 단계 없음 (보유 주식이 너무 적습니다).' },
  'vr-no-ladder': { en: 'No shares held, so this cycle has no ladder.', ko: '보유 주식이 없어 이번 사이클에는 매매 단계가 없습니다.' },
  'vr-buy-head': { en: '{name}  {ticker} — VR buy instruction', ko: '{name}  {ticker} — VR 매수 안내' },
  'vr-buy-line': { en: 'Buy {shares} sh (target {target} ÷ last close). Order type is your choice.', ko: '{shares}주를 매수하세요 (목표 {target} ÷ 최근 종가). 주문 유형은 자유롭게 정하세요.' },
  'vr-buy-small': { en: 'The target ({target}) is less than the price of one share at the last close ({price}), so there is nothing to buy yet.', ko: '목표 금액({target})이 최근 종가 기준 1주 가격({price})보다 작아 아직 매수할 수 없습니다.' },
  'vr-run-line': { en: 'VR run #{id} {ticker}', ko: 'VR 런 #{id} {ticker}' },
  'vr-holdings': { en: 'Shares: {shares}  Pool: {pool}', ko: '보유: {shares}주  Pool: {pool}' },
  'vr-no-cycle': { en: 'No cycle yet', ko: '아직 사이클이 없습니다' },
  'vr-warn-data-error': {
    en: 'VR market data error — the last close for {ticker} is missing or out of date, so run #{id} was skipped this morning. It will be retried on the next morning run; orders already placed are not affected.',
    ko: 'VR 시세 데이터 오류 — {ticker}의 최근 종가가 없거나 오래되어 오늘 아침에는 런 #{id}을(를) 건너뛰었습니다. 다음 아침 실행에서 다시 시도하며, 이미 낸 주문에는 영향이 없습니다.',
  },
  'vr-warn-run-error': {
    en: 'VR run error — run #{id} ({ticker}) could not be processed this morning. Open the run\'s page in the web app to check it.',
    ko: 'VR 런 오류 — 런 #{id} ({ticker})을(를) 오늘 아침에 처리하지 못했습니다. 웹 앱에서 이 런의 페이지를 열어 확인하세요.',
  },
  'vr-warn-list-error': {
    en: 'VR run error — the Value Rebalancing runs could not be loaded this morning; mean-reversion runs were processed as usual.',
    ko: 'VR 런 오류 — 오늘 아침 Value Rebalancing 런 목록을 불러오지 못했습니다. 평균 회귀 런은 평소대로 처리했습니다.',
  },
  'vr-cycle-held': {
    en: '{name}  {ticker} — VR: screenshot fills waiting to be confirmed: {n}. This morning\'s cycle step is held; orders already placed still stand. Confirm or reject the waiting fills on the run\'s Pending tab; a later morning run continues once none are waiting.',
    ko: '{name}  {ticker} — VR: 확인을 기다리는 스크린샷 체결: {n}건. 오늘 아침 사이클 진행을 보류했으며, 이미 낸 주문은 그대로 유효합니다. 런 페이지의 \'확인 대기\' 탭에서 대기 중인 체결을 확인하거나 반려하세요. 대기 중인 체결이 없으면 이후 아침 실행에서 이어서 진행합니다.',
  },
  'vr-cycle-held-question': {
    en: '{name}  {ticker} — VR: a screenshot sent on Telegram is still waiting for its strategy, so this morning\'s cycle step is held; orders already placed still stand. Choose a strategy there (a screenshot expires 24 hours after it was sent); a later morning run continues once none is waiting.',
    ko: '{name}  {ticker} — VR: 텔레그램으로 보낸 스크린샷이 아직 전략 선택을 기다리고 있어 오늘 아침 사이클 진행을 보류했으며, 이미 낸 주문은 그대로 유효합니다. 텔레그램에서 전략을 선택하세요(스크린샷은 보낸 지 24시간 뒤 만료됩니다). 기다리는 스크린샷이 없으면 이후 아침 실행에서 이어서 진행합니다.',
  },
  'split-recorded-head': {
    en: '{ticker}: the provider reports a {num}-for-{den} split on {date}. The stored prices were refreshed.',
    ko: '{ticker}: 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.',
  },
  'split-recorded-head-replaced': {
    en: '{ticker}: the provider now reports a {num}-for-{den} split on {date}. It replaces the split entered by hand. The stored prices were refreshed.',
    ko: '{ticker}: 가격 제공처가 이제 {date}의 {num}대 {den} 분할을 보고합니다. 직접 입력한 분할을 대체했고, 저장된 가격을 새로 받았습니다.',
  },
  'split-recorded-ib': {
    en: 'IB runs assume it until you answer: {list}. Answer on the run\'s page, or with "Split as assumed" under its next orders message.',
    ko: 'IB 런은 답하기 전까지 분할을 가정합니다: {list}. 런 페이지에서 답하거나, 다음 주문 메시지 아래의 "가정대로 분할" 버튼으로 답하세요.',
  },
  'split-recorded-runs-unknown': {
    en: 'The runs on this ticker could not be listed. An Infinite Buying run on it assumes the split until you answer it on the run\'s page.',
    ko: '이 종목의 런 목록을 읽지 못했습니다. 이 종목의 무한매수 런은 런 페이지에서 답하기 전까지 분할을 가정합니다.',
  },
  'split-recorded-ib-answered': {
    en: 'IB runs that already have an answer for that day keep it: {list}.',
    ko: '그날에 이미 답이 있는 IB 런은 그 답을 유지합니다: {list}.',
  },
  'split-recorded-ib-mismatch': {
    en: 'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: {list}.',
    ko: '다른 비율로 답한 IB 런이 있습니다. 답을 취소하고 다시 답하거나 수량과 가격을 수정하세요: {list}.',
  },
  'split-recorded-none': { en: 'No active or paused run trades it.', ko: '이 종목을 거래하는 활성 또는 일시정지 런이 없습니다.' },
  'split-recorded-near-owner': {
    en: 'A split entered by hand is recorded for {date}. If it is the same split, take its answers back and remove it, or it counts twice.',
    ko: '직접 입력한 분할이 {date}에 기록되어 있습니다. 같은 분할이라면 그 답을 취소하고 삭제하세요. 그렇지 않으면 두 번 반영됩니다.',
  },
  ...IB_CATALOG,
  ...IB_ASSUMED_CATALOG,
  ...IB_CAPTURE_CATALOG,
  ...IB_TAKE_PROFIT_CATALOG,
  ...PRICE_BARS_CATALOG,
  ...CLOSES_CATALOG,
  ...SPLIT_CALENDAR_CATALOG,
  ...SPLITS_CATALOG,
  ...SPLIT_HOLD_CATALOG,
}

export function t(code: string, lang: Lang, params?: Record<string, string | number>): string {
  const entry = CATALOG[code]
  const base = entry ? entry[lang] : code
  if (!params) return base
  return base.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''))
}

// Buckets are stored 0-based (Bucket.index, bucket_idx, bucketIndex). Every text shown to
// the operator numbers them from 1, like the web bucket board: pass bucketNo(index) as the
// {bucket} / {index} param, never the raw index.
export function bucketNo(index: number): number {
  return index + 1
}
