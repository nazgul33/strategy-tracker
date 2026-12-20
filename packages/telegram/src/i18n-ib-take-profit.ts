import type { MsgEntry } from './i18n'

/** The line that tells the owner, once per run and day, that a take-profit price was reached in the stored candles (and that shares are assumed sold, or that the day is settled and nothing is). */
export const IB_TAKE_PROFIT_CATALOG = {
  'ib-take-profit-assumed': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}). {shares} sh are assumed sold at {price}. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day is over.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 {time}(뉴욕 시간)부터 30분 사이에 도달했습니다 ({session}). {shares}주가 {price}에 매도된 것으로 가정합니다. 다르게 체결되었다면 런 페이지에서 체결을 입력하세요. 체결되지 않았다면 장이 끝난 뒤 런 페이지의 "수정 후 기록"을 사용하세요.',
  },
  'ib-take-profit-assumed-high': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the regular session (the day\'s high was {high}). {shares} sh are assumed sold at {price}. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day is over.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 정규장에서 도달했습니다 (그날의 고가는 {high}였습니다). {shares}주가 {price}에 매도된 것으로 가정합니다. 다르게 체결되었다면 런 페이지에서 체결을 입력하세요. 체결되지 않았다면 장이 끝난 뒤 런 페이지의 "수정 후 기록"을 사용하세요.',
  },
  'ib-take-profit-misfit': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}), but the run\'s fills do not hold with that sale, so nothing is assumed sold. If the order filled, book it on the run\'s page.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 {time}(뉴욕 시간)부터 30분 사이에 도달했지만 ({session}), 이 런의 체결과 맞지 않아 매도된 것으로 가정하지 않습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.',
  },
  'ib-take-profit-settled': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}), but {date} is already settled, so nothing is assumed. If the order filled, book it on the run\'s page.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 {time}(뉴욕 시간)부터 30분 사이에 도달했지만 ({session}), {date}은(는) 이미 확정되어 아무것도 가정하지 않습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.',
  },
  'ib-take-profit-settled-high': {
    en: '{name} ({ticker}): the take-profit price {price} was reached in the regular session (the day\'s high was {high}), but {date} is already settled, so nothing is assumed. If the order filled, book it on the run\'s page.',
    ko: '{name} ({ticker}): 익절 가격 {price}에 정규장에서 도달했지만 (그날의 고가는 {high}였습니다), {date}은(는) 이미 확정되어 아무것도 가정하지 않습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.',
  },
  'ib-take-profit-withdrawn': {
    en: '{name} ({ticker}): corrected price data no longer shows today\'s take-profit price {price} reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run\'s page.',
    ko: '{name} ({ticker}): 가격 데이터가 수정되어 오늘의 익절 가격 {price}에 도달한 것으로 더 이상 보이지 않습니다. 앞서 보낸 안내는 더 이상 맞지 않으며, 오늘 매도된 것으로 가정하는 것은 없습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.',
  },
  'ib-take-profit-withdrawn-day': {
    en: '{name} ({ticker}): corrected price data no longer shows the take-profit price {price} of {date} reached. The earlier line about it no longer holds: nothing is assumed sold that day. If the order filled, book it on the run\'s page.',
    ko: '{name} ({ticker}): 가격 데이터가 수정되어 {date} 익절 가격 {price}에 도달한 것으로 더 이상 보이지 않습니다. 앞서 보낸 안내는 더 이상 맞지 않으며, 그날 매도된 것으로 가정하는 것은 없습니다. 주문이 체결되었다면 런 페이지에서 기록하세요.',
  },
} satisfies Record<string, MsgEntry>
