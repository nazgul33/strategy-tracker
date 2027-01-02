import type { MsgEntry } from './i18n'

/** The texts of the split pause of every strategy. */
export const SPLIT_PAUSE_CATALOG = {
  'split-pause-line': {
    en: 'Paused: split {num} for {den}, not answered',
    ko: '일시정지: {num}대 {den} 분할, 답하지 않음',
  },
  'split-pause-line-no-ratio': { en: 'Paused: a split, not answered', ko: '일시정지: 주식 분할, 답하지 않음' },
  'split-pause-line-check': {
    en: 'Paused: split {num} for {den}, check the count and resume',
    ko: '일시정지: {num}대 {den} 분할, 수량을 확인하고 재개하세요',
  },
  'split-pause-line-check-no-ratio': { en: 'Paused: a split, check the count and resume', ko: '일시정지: 주식 분할, 수량을 확인하고 재개하세요' },
  'split-pause-already-counted': {
    en: 'The run already counts this split: {shares} shares. Check the count and resume.',
    ko: '이 런은 이미 이 분할을 반영합니다: {shares}주. 수량을 확인하고 재개하세요.',
  },
  'split-pause-one-more': {
    en: 'Your "no split" stands. One more split waits for your answer: {ticker} {num} for {den} on {day}. The run stays paused.',
    ko: '"분할 없음"은 그대로입니다. 답할 분할이 하나 더 있습니다: {ticker} {num}대 {den}, {day}. 런은 일시정지 상태입니다.',
  },
  'split-pause-ratio': { en: '{num} for {den}', ko: '{num}대 {den}' },
  'split-pause-head': {
    en: '{ticker} split {ratio} on {day}. Run {id} "{name}" is paused.',
    ko: '{ticker} {ratio} 분할, {day}. 런 {id} "{name}"을(를) 일시정지했습니다.',
  },
  'split-pause-head-jump': {
    en: 'A price check compared {ticker} {before} (close of {beforeOn}) with {after} ({afterOn}). That fits a split of {ratio}. It can also be a real fall. Look at your share count at the broker. Run {id} "{name}" is paused.',
    ko: '가격 점검에서 {ticker} {before}({beforeOn} 종가)와 {after}({afterOn})를 비교했습니다. {ratio} 분할에 해당하는 차이입니다. 실제 하락일 수도 있습니다. 증권사에서 보유 수량을 확인하세요. 런 {id} "{name}"을(를) 일시정지했습니다.',
  },
  'split-pause-head-missing': {
    en: 'The last closes of {ticker} ({days}) are missing. That happens around a split. Run {id} "{name}" is paused.',
    ko: '{ticker}의 최근 종가({days})가 없습니다. 분할 전후에 생기는 일입니다. 런 {id} "{name}"을(를) 일시정지했습니다.',
  },
  'split-pause-head-amended': {
    en: 'The split of {ticker} on {day} is {ratio} now, not {was}. Run {id} "{name}" is paused.',
    ko: '{day} {ticker} 분할 비율이 {was}이(가) 아니라 {ratio}(으)로 바뀌었습니다. 런 {id} "{name}"은(는) 일시정지 상태입니다.',
  },
  'split-pause-head-plain': { en: 'Run {id} "{name}" is paused.', ko: '런 {id} "{name}"은(는) 일시정지 상태입니다.' },
  'split-pause-stays': { en: 'You had paused this run yourself. It stays paused until you resume it.', ko: '직접 일시정지한 런입니다. 재개할 때까지 일시정지 상태로 남습니다.' },
  'split-pause-cancel': { en: 'Cancel at the broker, if they are still there: {orders}.', ko: '증권사에 아직 남아 있으면 취소하세요: {orders}.' },
  'split-pause-filled': { en: 'If one of them has filled already, book that fill first.', ko: '이미 체결된 주문이 있으면 그 체결을 먼저 기록하세요.' },
  // MR and VR refuse a fill of the split's day until he answers, and a fill from before it once he has; a run he paused himself takes no screenshot.
  'split-pause-filled-shot': {
    en: 'If one of them has filled already, do this before you answer: book a fill from before the split\'s day; for a fill of that day or later, send its screenshot, which waits in Pending.',
    ko: '이미 체결된 주문이 있으면 답하기 전에 처리하세요. 분할일 전의 체결은 기록하고, 분할일 당일부터의 체결은 스크린샷을 보내세요. 스크린샷은 확인 대기에서 기다립니다.',
  },
  'split-pause-filled-after': {
    en: 'If one of them has filled already: book a fill from before the split\'s day before you answer, and a fill of that day or later after you answer.',
    ko: '이미 체결된 주문이 있으면, 분할일 전의 체결은 답하기 전에 기록하고 분할일 당일부터의 체결은 답한 뒤에 기록하세요.',
  },
  'split-pause-late-limit': {
    en: 'Your sell limit {order} can be live until 19:50. If it fills, book the fill first.',
    ko: '지정가 매도 주문 {order}은(는) 19:50까지 살아 있을 수 있습니다. 체결되면 그 체결을 먼저 기록하세요.',
  },
  'split-pause-ask': {
    en: 'You held {before} shares. How many do you hold now? Other numbers: on the run page.',
    ko: '{before}주를 보유하고 있었습니다. 지금은 몇 주입니까? 다른 수량은 런 페이지에서 입력하세요.',
  },
  'split-pause-ask-lieu': {
    en: 'With {shares} shares, an estimated ${cash} cash in lieu is booked too.',
    ko: '{shares}주로 답하면 현금 정산 ${cash}(추정)도 함께 기록됩니다.',
  },
  'split-pause-cycle-kept': { en: 'V, band and Pool of this cycle stay from the old count.', ko: '이 사이클의 V, 밴드, Pool은 이전 수량 기준 그대로입니다.' },
  'split-pause-ask-no-ratio': {
    en: 'If it was a split, enter the ratio and your share count on the run page. If not, press No split.',
    ko: '분할이었다면 런 페이지에서 비율과 보유 수량을 입력하세요. 아니면 "분할 없음"을 누르세요.',
  },
  'split-pause-ask-no-shares': {
    en: 'The run holds no shares. Enter the ratio on the run page, or press No split.',
    ko: '이 런은 보유 수량이 없습니다. 런 페이지에서 비율을 입력하거나 "분할 없음"을 누르세요.',
  },
  'split-pause-ask-no-shares-ratio': {
    en: 'The run holds no shares, so the split changes no figure. If an order from before the split has filled, book that fill first. Then confirm the split, or press No split.',
    ko: '이 런은 보유 수량이 없어 분할로 바뀌는 수치가 없습니다. 분할 전에 낸 주문이 체결되었다면 그 체결을 먼저 기록하세요. 그런 다음 분할을 확인하거나 "분할 없음"을 누르세요.',
  },
  'split-pause-ask-no-shares-listed': {
    en: 'The run holds no shares, so the split changes no figure. Confirm the split, or press No split.',
    ko: '이 런은 보유 수량이 없어 분할로 바뀌는 수치가 없습니다. 분할을 확인하거나 "분할 없음"을 누르세요.',
  },
  'split-pause-no-shares': {
    en: 'The run counts no shares now, so there is no count to check. Resume it when you want it to go on.',
    ko: '이 런은 지금 0주로 계산하므로 확인할 수량이 없습니다. 계속하려면 재개하세요.',
  },
  'split-pause-ib-recorded': {
    en: 'The run counts {shares} shares now. Compare with the broker, then resume.',
    ko: '이 런은 지금 {shares}주로 계산합니다. 증권사 수량과 비교한 뒤 재개하세요.',
  },
  'split-pause-ib-enter': { en: 'Enter the split, or answer "no split", on the run page.', ko: '런 페이지에서 분할을 입력하거나 "분할 없음"으로 답하세요.' },
  'split-pause-fills': {
    en: 'Fills dated on or after the split: {days}. If it was a split: delete each on the run page, answer, then book each again. "No split" works at once.',
    ko: '분할일 이후 날짜의 체결: {days}. 분할이었다면 런 페이지에서 삭제하고 답한 뒤 다시 기록하세요. "분할 없음"은 바로 할 수 있습니다.',
  },
  'split-pause-fills-day': { en: '{count} on {day}', ko: '{day} {count}건' },
  'split-pause-after-none': {
    en: 'The provider now records {ticker} {ratio} on {day}. Your "no split" still stands: the run counts {shares} shares.',
    ko: '가격 제공처가 이제 {day} {ticker} {ratio} 분할을 기록했습니다. "분할 없음"은 그대로이며, 런은 {shares}주로 계산합니다.',
  },
  'split-pause-gone': { en: 'The expected split of {ticker} is gone. Resume the run.', ko: '예정되었던 {ticker} 분할이 사라졌습니다. 런을 재개하세요.' },
  'split-pause-now-recorded': { en: 'The split of {ticker} is recorded. Check the count and resume.', ko: '{ticker} 분할이 기록되었습니다. 수량을 확인하고 재개하세요.' },
  'split-pause-removed-ib': {
    en: 'The split of {day} that you entered on another run was removed. This run counted it: {before} shares. It counts {shares} shares now. Check the count.',
    ko: '다른 런에서 입력한 {day} 분할이 삭제되었습니다. 이 런은 그 분할을 반영해 {before}주였고, 지금은 {shares}주로 계산합니다. 수량을 확인하세요.',
  },
  'split-pause-removed-answered': {
    en: 'The split of {day} that you entered on another run was removed. This run counted it. Your answer of {shares} shares stands. If it is right, resume. If not, take the answer back on the run page.',
    ko: '다른 런에서 입력한 {day} 분할이 삭제되었습니다. 이 런은 그 분할을 반영했습니다. {shares}주라는 답은 그대로입니다. 맞으면 재개하고, 아니면 런 페이지에서 답을 취소하세요.',
  },
  'split-pause-line-ask': {
    en: 'Run {id} "{name}" is paused{since}: {ticker} split {ratio}. Answer on the run page how many shares you hold.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: {ticker} {ratio} 분할. 런 페이지에서 보유 수량을 답하세요.',
  },
  'split-pause-line-ask-ib': {
    en: 'Run {id} "{name}" is paused{since}: {ticker} split {ratio}. Enter the split, or answer "no split", on the run page.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: {ticker} {ratio} 분할. 런 페이지에서 분할을 입력하거나 "분할 없음"으로 답하세요.',
  },
  'split-pause-line-denied-ib': {
    en: 'Run {id} "{name}" is paused{since}: {ticker} split {ratio} is recorded after your "no split". On the run page, press Count the split or No split, I am sure.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: "분할 없음" 이후 {ticker} {ratio} 분할이 기록되었습니다. 런 페이지에서 "분할 반영" 또는 "분할 없음, 확실합니다"를 누르세요.',
  },
  'split-pause-line-recorded': {
    en: 'Run {id} "{name}" is paused{since}: the split is recorded: check the count and resume.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: 분할이 기록되었습니다. 수량을 확인하고 재개하세요.',
  },
  'split-pause-line-gone': {
    en: 'Run {id} "{name}" is paused{since}: the expected split is gone: resume.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: 예정되었던 분할이 사라졌습니다. 재개하세요.',
  },
  'split-pause-line-removed': {
    en: 'Run {id} "{name}" is paused{since}: the split you entered was removed: check the count and resume.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: 입력한 분할이 삭제되었습니다. 수량을 확인하고 재개하세요.',
  },
  'split-pause-line-jump': {
    en: 'Run {id} "{name}" is paused{since}: {ticker} moved like a split. Answer on the run page.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: {ticker} 가격이 분할처럼 움직였습니다. 런 페이지에서 답하세요.',
  },
  'split-pause-line-missing': {
    en: 'Run {id} "{name}" is paused{since}: the last closes of {ticker} are missing. Enter the split, or answer "no split", on the run page.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: {ticker}의 최근 종가가 없습니다. 런 페이지에서 분할을 입력하거나 "분할 없음"으로 답하세요.',
  },
  'split-pause-line-answered': {
    en: 'Run {id} "{name}" is paused{since}: answered. Resume it when you want it to go on.',
    ko: '런 {id} "{name}"은(는) {since}일시정지: 답했습니다. 계속하려면 재개하세요.',
  },
  'split-pause-since': { en: ' since {day}', ko: '{day}부터 ' },
  'split-pause-status': { en: 'Run {id} "{name}" ({ticker}): {line}', ko: '런 {id} "{name}" ({ticker}): {line}' },
  'split-pause-refused': {
    en: '{ticker} split on {day} is not answered. Answer it on the run page first.',
    ko: '{day} {ticker} 분할에 아직 답하지 않았습니다. 먼저 런 페이지에서 답하세요.',
  },
  'split-pause-resumed': { en: 'Run {id} goes on.', ko: '런 {id}을(를) 재개했습니다.' },
  'split-pause-active': { en: 'Run {id} is running already.', ko: '런 {id}은(는) 이미 실행 중입니다.' },
  'split-pause-closed': { en: 'Run {id} is closed.', ko: '런 {id}은(는) 종료되었습니다.' },
  'split-pause-counted': {
    en: 'The run counts {shares} shares now. Check the count, then resume.',
    ko: '이 런은 지금 {shares}주로 계산합니다. 수량을 확인한 뒤 재개하세요.',
  },
  'split-pause-count-refused': {
    en: 'The cycle has ended since, so the "no split" cannot be removed. Enter today\'s shares and average by hand on the run page.',
    ko: '그 뒤에 사이클이 끝나 "분할 없음"을 삭제할 수 없습니다. 런 페이지에서 오늘의 수량과 평단가를 직접 입력하세요.',
  },
  'split-pause-btn-resume': { en: 'Resume', ko: '재개' },
  'split-pause-btn-confirm': { en: 'Confirm split', ko: '분할 확인' },
  'split-pause-btn-none': { en: 'No split', ko: '분할 없음' },
  'split-pause-btn-shares': { en: '{shares} shares', ko: '{shares}주' },
  'split-pause-btn-count': { en: 'Count the split', ko: '분할 반영' },
  'split-pause-btn-sure': { en: 'No split, I am sure', ko: '분할 없음, 확실합니다' },
  'split-pause-side-buy': { en: 'BUY', ko: '매수' },
  'split-pause-side-sell': { en: 'SELL', ko: '매도' },
  'split-pause-type-loc': { en: 'LOC', ko: 'LOC' },
  'split-pause-type-limit': { en: 'limit', ko: '지정가' },
  'split-pause-type-market': { en: 'market', ko: '시장가' },
  'split-pause-type-stop': { en: 'stop', ko: '스톱' },
  'split-pause-order': { en: '{side} {type} {shares} @ {price}', ko: '{side} {type} {shares} @ {price}' },
  'split-pause-order-market': { en: '{side} {type} {shares}', ko: '{side} {type} {shares}' },
  // what became of today's orders, after an answer or a Resume
  'today-same': { en: 'Nothing changed. Place again only what you cancelled.', ko: '바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.' },
  'today-after-close': {
    en: 'Too late for today\'s orders: the market has closed. The next orders come tomorrow morning.',
    ko: '오늘 주문을 넣기에는 늦었습니다. 장이 마감되었습니다. 다음 주문은 내일 아침에 옵니다.',
  },
  'today-not-trading': {
    en: 'The market is closed today. The next orders come on the next trading morning.',
    ko: '오늘은 휴장입니다. 다음 주문은 다음 거래일 아침에 옵니다.',
  },
  'today-before-morning': { en: 'It is before the morning run: today\'s orders come with it.', ko: '아직 아침 작업 전입니다. 오늘 주문은 아침 작업에서 옵니다.' },
  'today-no-price': { en: 'There is no price of today yet. The orders follow when there is one.', ko: '아직 오늘 가격이 없습니다. 가격이 생기면 주문을 보냅니다.' },
  'today-no-close': {
    en: 'There is no last close yet, so no orders go out now. Run the morning pipeline again once there is one.',
    ko: '아직 최근 종가가 없어 지금은 주문을 보내지 않습니다. 종가가 생기면 아침 파이프라인을 다시 실행하세요.',
  },
  'today-prices-pending': { en: 'Answered. The orders follow when the prices of {ticker} are corrected.', ko: '답했습니다. {ticker} 가격이 정정되면 주문을 보냅니다.' },
  'today-deleted-fills': {
    en: 'You deleted fills to answer. Book them again. The next orders come tomorrow morning.',
    ko: '답하려고 삭제한 체결이 있습니다. 다시 기록하세요. 다음 주문은 내일 아침에 옵니다.',
  },
  'today-own-pause': {
    en: 'You paused this run today after its orders went out. The next orders come tomorrow morning.',
    ko: '오늘 주문이 나간 뒤에 직접 일시정지한 런입니다. 다음 주문은 내일 아침에 옵니다.',
  },
  // It may be said while another job's send is under way, so it does not say the list has arrived.
  'today-already-out': {
    en: 'Today\'s orders have gone out or are on their way. If none arrive, see the run page.',
    ko: '오늘 주문은 이미 보냈거나 보내는 중입니다. 받지 못했다면 런 페이지를 확인하세요.',
  },
  'today-split-open': {
    en: 'A split is open for this run, so no orders go out. Answer it or press Resume on the run page, or with the buttons of the pause message.',
    ko: '이 런에 처리하지 않은 분할이 있어 주문을 보내지 않습니다. 런 페이지나 일시정지 메시지의 버튼으로 답하거나 재개를 누르세요.',
  },
  'today-ladder-stands': {
    en: 'No new ladder goes out for this cycle. Orders you have for it stand: place again only what you cancelled. See what is left on the run page.',
    ko: '이번 사이클의 새 사다리는 보내지 않습니다. 이번 사이클에 넣은 주문은 그대로 두고, 취소한 주문만 다시 넣으세요. 남은 주문은 런 페이지에서 확인하세요.',
  },
  'today-blocked': { en: 'No new orders go out now. See the run page.', ko: '지금은 새 주문을 보내지 않습니다. 런 페이지를 확인하세요.' },
  'today-no-more-passes': {
    en: 'There is no price of today, and the app has stopped trying for today. Place by hand what you still want today. The next orders come on the next trading morning.',
    ko: '오늘 가격이 없고, 앱은 오늘 더 이상 시도하지 않습니다. 오늘 넣을 주문은 직접 넣으세요. 다음 주문은 다음 거래일 아침에 옵니다.',
  },
  'today-step-due': { en: 'The next cycle step comes with the next morning message.', ko: '다음 사이클 단계는 다음 아침 메시지로 옵니다.' },
  'today-failed': { en: 'The run goes on, but today\'s orders could not be sent. See the run page.', ko: '런은 이어지지만 오늘 주문을 보내지 못했습니다. 런 페이지를 확인하세요.' },
  'today-fill': {
    en: 'You have a fill of today: {fills}. The books count it from tomorrow, so the app makes no new list today.{voided}{split} Place by hand what you still want today. The next orders come tomorrow morning.',
    ko: '오늘 체결이 있습니다: {fills}. 장부에는 내일부터 반영되므로 오늘은 새 주문 목록을 만들지 않습니다.{voided}{split} 오늘 넣을 주문은 직접 넣으세요. 다음 주문은 내일 아침에 옵니다.',
  },
  'today-fill-voided': { en: ' Voided, at the old prices: {voided}.', ko: ' 취소 대상(분할 전 가격): {voided}.' },
  'today-fill-split': { en: ' The split is {ratio}: {new}.', ko: ' 분할 비율 {ratio}: {new}.' },
  'today-fill-item': { en: '{side} {shares} @ {price}', ko: '{side} {shares} @ {price}' },
  'today-fill-waiting': { en: '{fill} (waiting in Pending)', ko: '{fill} (대기 목록에 있음)' },
} satisfies Record<string, MsgEntry>
