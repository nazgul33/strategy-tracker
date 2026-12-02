import type { MsgEntry } from './i18n'

/** The line that tells the owner, once per run and day, that a take-profit price was reached in the stored candles (and that shares are assumed sold, or that the day is settled and nothing is). */
export const IB_TAKE_PROFIT_CATALOG: Record<string, MsgEntry> = {
  'ib-take-profit-assumed': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}). {shares} shares are assumed sold at {price}. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day\'s close is counted.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 {time}(뉴욕 시간)부터 30분 사이에 도달했습니다 ({session}). {shares}주가 {price}에 매도된 것으로 가정합니다. 다르게 체결되었다면 런 페이지에서 체결을 입력하세요. 체결되지 않았다면 그날의 종가가 반영된 뒤 런 페이지의 "수정 후 기록"을 사용하세요.',
  },
  'ib-take-profit-assumed-high': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the regular session (the day\'s high was {high}). {shares} shares are assumed sold at {price}. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day\'s close is counted.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 정규장에서 도달했습니다 (그날의 고가는 {high}였습니다). {shares}주가 {price}에 매도된 것으로 가정합니다. 다르게 체결되었다면 런 페이지에서 체결을 입력하세요. 체결되지 않았다면 그날의 종가가 반영된 뒤 런 페이지의 "수정 후 기록"을 사용하세요.',
  },
  'ib-take-profit-settled': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}), but {date} is already settled, so nothing is assumed. If the order filled, book it on the run\'s page.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 {time}(뉴욕 시간)부터 30분 사이에 도달했지만 ({session}), {date}은(는) 이미 확정되어 아무것도 가정하지 않습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.',
  },
  'ib-take-profit-settled-high': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the regular session (the day\'s high was {high}), but {date} is already settled, so nothing is assumed. If the order filled, book it on the run\'s page.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 정규장에서 도달했지만 (그날의 고가는 {high}였습니다), {date}은(는) 이미 확정되어 아무것도 가정하지 않습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.',
  },
}
