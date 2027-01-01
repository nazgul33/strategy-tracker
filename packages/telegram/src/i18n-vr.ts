import type { MsgEntry } from './i18n'

/** Value Rebalancing cycle, ladder, buy instruction and warning texts. */
export const VR_CATALOG = {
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
  'vr-paused-line': { en: 'Paused.', ko: '일시정지 중입니다.' },
  'vr-waiting': { en: 'Fills waiting to be confirmed: {n}', ko: '확인을 기다리는 체결: {n}건' },
  'vr-orders-unchecked': { en: 'The split check of this run could not be read, so its orders are not shown. Send /orders again.', ko: '이 런의 분할 확인을 읽지 못해 주문을 표시하지 않습니다. /orders를 다시 보내세요.' },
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
  'vr-cycle-held-overdue': {
    en: 'The cycle step has been due since {due}. If it is still held on {reanchor}, the schedule restarts from the day it clears, and the deposits of the skipped cycles are not booked.',
    ko: '사이클 진행 예정일은 {due}였습니다. {reanchor}에도 보류 중이면 보류가 풀린 날부터 일정이 다시 시작되며, 건너뛴 사이클의 입금은 반영되지 않습니다.',
  },
  'vr-cycle-reanchored': {
    en: 'The schedule restarted today; the next cycle is due on {next}.',
    ko: '일정이 오늘부터 다시 시작되었습니다. 다음 사이클은 {next}에 시작합니다.',
  },
  'vr-cycle-short': {
    en: 'This cycle is short: the next one is due on {next}, on the original schedule.',
    ko: '이번 사이클은 기간이 짧습니다. 다음 사이클은 원래 일정대로 {next}에 시작합니다.',
  },
  'vr-cycle-held': {
    en: '{name}  {ticker} — VR: screenshot fills waiting to be confirmed: {n}. This morning\'s cycle step is held; orders already placed still stand. Confirm or reject the waiting fills on the run\'s Pending tab; a later morning run continues once none are waiting. Once nothing waits, \'Run morning pipeline\' in the web app continues today.',
    ko: '{name}  {ticker} — VR: 확인을 기다리는 스크린샷 체결: {n}건. 오늘 아침 사이클 진행을 보류했으며, 이미 낸 주문은 그대로 유효합니다. 런 페이지의 \'확인 대기\' 탭에서 대기 중인 체결을 확인하거나 반려하세요. 대기 중인 체결이 없으면 이후 아침 실행에서 이어서 진행합니다. 대기 항목이 모두 없어지면 웹 앱에서 \'아침 파이프라인 실행\'을 눌러 오늘 바로 이어서 진행할 수 있습니다.',
  },
  'vr-cycle-held-question': {
    en: '{name}  {ticker} — VR: a screenshot sent on Telegram is still waiting for its strategy, so this morning\'s cycle step is held; orders already placed still stand. Choose a strategy there (a screenshot expires 24 hours after it was sent); a later morning run continues once none is waiting. Once nothing waits, \'Run morning pipeline\' in the web app continues today.',
    ko: '{name}  {ticker} — VR: 텔레그램으로 보낸 스크린샷이 아직 전략 선택을 기다리고 있어 오늘 아침 사이클 진행을 보류했으며, 이미 낸 주문은 그대로 유효합니다. 텔레그램에서 전략을 선택하세요(스크린샷은 보낸 지 24시간 뒤 만료됩니다). 기다리는 스크린샷이 없으면 이후 아침 실행에서 이어서 진행합니다. 대기 항목이 모두 없어지면 웹 앱에서 \'아침 파이프라인 실행\'을 눌러 오늘 바로 이어서 진행할 수 있습니다.',
  },
  'vr-cycle-held-queued': {
    en: '{name}  {ticker} — VR: a screenshot for this run is queued and being read, so this morning\'s cycle step is held; orders already placed still stand. A later morning run continues once it is in. Once nothing waits, \'Run morning pipeline\' in the web app continues today.',
    ko: '{name}  {ticker} — VR: 이 런의 스크린샷이 대기열에 있고 읽는 중이라 오늘 아침 사이클 진행을 보류했으며, 이미 낸 주문은 그대로 유효합니다. 반영되면 이후 아침 실행에서 이어서 진행합니다. 대기 항목이 모두 없어지면 웹 앱에서 \'아침 파이프라인 실행\'을 눌러 오늘 바로 이어서 진행할 수 있습니다.',
  },
} satisfies Record<string, MsgEntry>
