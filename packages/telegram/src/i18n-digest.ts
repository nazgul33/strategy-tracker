import type { MsgEntry } from './i18n'

// Notice codes (from computeOrders + day pipeline) covered here:
//   no-bucket-available, shares-zero (params.price), unconfirmed (params.count, params.date).
// Plus digest/bot chrome: header, trade-date, skip, age, age-forced, closed, reminder, start, help.
// Plus the calendar and morning-pipeline warnings.
export const DIGEST_CATALOG = {
  'no-bucket-available': { en: 'no bucket available', ko: '사용 가능한 버킷 없음' },
  'shares-zero': { en: 'shares zero', ko: '주식 수 0' },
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
  'ib-market-closed': { en: '⚠️ The outside calendar says the market is closed today ({date}), but the app\'s calendar says it is open. No Infinite Buying orders were sent. If it is closed, add {date} to the app\'s calendar and redeploy before the next 04:30 New York, or the next trading day\'s orders wait for this day\'s close.', ko: '⚠️ 외부 캘린더는 오늘({date}) 휴장이라고 하지만 앱 캘린더는 개장일로 봅니다. 무한매수 주문을 보내지 않았습니다. 휴장이라면 다음 뉴욕 시간 04:30 전에 앱 캘린더에 이 날짜를 추가하고 다시 배포하세요. 그렇지 않으면 다음 거래일 주문이 이날 종가를 기다립니다.' },
  'ib-market-closed-some': { en: '⚠️ The outside calendar says the market is closed today ({date}), but the app\'s calendar says it is open. Orders went out earlier today for some Infinite Buying runs and not for the others. If it is closed, cancel at your broker the orders that went out, add {date} to the app\'s calendar and redeploy before the next 04:30 New York, or the next trading day\'s orders wait for this day\'s close.', ko: '⚠️ 외부 캘린더는 오늘({date}) 휴장이라고 하지만 앱 캘린더는 개장일로 봅니다. 오늘 일부 무한매수 런의 주문은 이미 보냈고 나머지 런의 주문은 보내지 않았습니다. 휴장이라면 이미 보낸 주문을 증권사에서 취소하고, 다음 뉴욕 시간 04:30 전에 앱 캘린더에 이 날짜를 추가하고 다시 배포하세요. 그렇지 않으면 다음 거래일 주문이 이날 종가를 기다립니다.' },
  'ib-market-closed-press': { en: 'If the market is open, press "The market is open" for each run below, or on its page.', ko: '개장일이라면 아래에서 각 런의 "시장이 열렸습니다" 버튼을 누르거나 런 페이지에서 누르세요.' },
  'warn-conflict': { en: 'Calendar conflict — local and remote calendars disagree. No orders today, please check manually', ko: '캘린더 불일치 — 로컬·원격 캘린더가 엇갈립니다. 오늘 주문을 내지 말고 확인해 주세요' },
  'warn-data-error': { en: 'Market data error — run #{id} {ticker}: last close unavailable or stale. Today\'s orders for this run could not be computed.', ko: '시세 데이터 오류 — 런 #{id} {ticker}: 최근 종가를 가져올 수 없습니다. 오늘 런의 주문을 계산할 수 없습니다.' },
  'warn-pipeline-error': { en: 'Morning pipeline error — the pipeline stopped before any run was planned. Check the server log, then run the morning pipeline again.', ko: '아침 파이프라인 오류 — 런을 하나도 계획하지 못하고 중단되었습니다. 서버 로그를 확인한 뒤 아침 파이프라인을 다시 실행하세요.' },
  'warn-run-error': { en: 'Morning pipeline error — run #{id} {ticker}: today\'s orders could not be planned. Check this run\'s Orders tab in the web app; if today\'s orders are missing, run the morning pipeline again.', ko: '아침 파이프라인 오류 — 런 #{id} {ticker}: 오늘 주문을 계획하지 못했습니다. 웹 앱에서 이 런의 주문 탭을 확인하고, 오늘 주문이 없으면 아침 파이프라인을 다시 실행하세요.' },
  'warn-run-split': { en: 'Morning pipeline error — run #{id} {ticker}: the split of {day} ({num} for {den}) has no answer, so today\'s orders were not planned. Run the morning pipeline again: it pauses the run and asks about the split.', ko: '아침 파이프라인 오류 — 런 #{id} {ticker}: {day}의 {num}대 {den} 분할에 아직 답이 없어 오늘 주문을 계획하지 않았습니다. 아침 파이프라인을 다시 실행하면 런을 일시정지하고 분할을 묻습니다.' },
  'warn-run-split-no-ratio': { en: 'Morning pipeline error — run #{id} {ticker}: a stock split of {day} has no answer, so today\'s orders were not planned. Run the morning pipeline again: it pauses the run and asks about the split.', ko: '아침 파이프라인 오류 — 런 #{id} {ticker}: {day}의 주식 분할에 아직 답이 없어 오늘 주문을 계획하지 않았습니다. 아침 파이프라인을 다시 실행하면 런을 일시정지하고 분할을 묻습니다.' },
  'run-already-planned': { en: 'ℹ️ Run #{id} {ticker}: today\'s orders were already planned, so this run was not planned again.', ko: 'ℹ️ 런 #{id} {ticker}: 오늘 주문이 이미 계획되어 있어 다시 계획하지 않았습니다.' },
} satisfies Record<string, MsgEntry>
