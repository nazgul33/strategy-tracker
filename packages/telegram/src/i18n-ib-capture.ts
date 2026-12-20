import type { MsgEntry } from './i18n'

/** The reply to a screenshot taken in for an Infinite Buying run: what waits on its Pending tab and how it was checked against the day's orders. */
export const IB_CAPTURE_CATALOG = {
  'ib-capture-waiting': {
    en: 'IB run #{id} {ticker}: fills waiting: {n}. Confirm on the run\'s Pending tab in the web app.',
    ko: 'IB 런 #{id} {ticker}: 체결 {n}건이 확인을 기다립니다. 웹 앱의 런 페이지 \'확인 대기\' 탭에서 확인하세요.',
  },
  'ib-capture-labels': { en: 'Of those: {list}.', ko: '이 중 {list}.' },
  'ib-capture-label-as-expected': { en: '{n} as expected', ko: '주문대로 {n}건' },
  'ib-capture-label-differs': { en: '{n} differing from the order', ko: '주문과 다른 것 {n}건' },
  'ib-capture-label-already-booked': { en: '{n} for an order already booked', ko: '이미 기록된 주문의 것 {n}건' },
  'ib-capture-label-not-expected': { en: '{n} not expected', ko: '주문에 없던 것 {n}건' },
  'ib-capture-label-no-orders': { en: '{n} on a day with no orders', ko: '주문이 없던 날의 것 {n}건' },
  'ib-capture-label-not-checked': { en: '{n} not checked yet', ko: '아직 대조하지 않은 것 {n}건' },
  'ib-capture-dropped': {
    en: 'Dropped as already booked, waiting or rejected: {n}.',
    ko: '이미 기록되었거나 확인 대기 중이거나 반려된 체결 {n}건은 제외했습니다.',
  },
  'ib-capture-possible-dup': {
    en: 'Marked as possible duplicates: {n}. Check them before confirming. On a day with no orders sent, every booked fill of the side counts.',
    ko: '{n}건은 중복일 수 있어 표시해 두었습니다 — 확인하기 전에 살펴보세요. 주문을 보내지 않은 날에는 그쪽의 기록된 체결이 모두 비교 대상입니다.',
  },
  'ib-capture-none': {
    en: 'IB run #{id} {ticker}: nothing new to confirm. Fills in this screenshot already booked, waiting or rejected: {n}.',
    ko: 'IB 런 #{id} {ticker}: 새로 확인할 체결이 없습니다. 이 스크린샷의 체결 {n}건은 이미 기록되었거나 확인 대기 중이거나 반려되었습니다.',
  },
  'ib-status-waiting': { en: '{n} screenshot fills wait on the run page.', ko: '스크린샷 체결 {n}건이 런 페이지에서 확인을 기다립니다.' },
  'ib-status-waiting-one': { en: '1 screenshot fill waits on the run page.', ko: '스크린샷 체결 1건이 런 페이지에서 확인을 기다립니다.' },
  'ib-capture-duplicate': {
    en: 'IB run #{id} {ticker}: this screenshot was already taken in for this run. Nothing was added.',
    ko: 'IB 런 #{id} {ticker}: 이 스크린샷은 이 런에 이미 받아 두었습니다. 추가된 체결은 없습니다.',
  },
} satisfies Record<string, MsgEntry>
