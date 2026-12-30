import type { ISODate } from '@st/core'
import { toMyriadthsOrNull } from '../numbers'
import type { OrderState, OrderType } from '../types'
import { foldAmendments } from './amend'
import type { MeritzClient } from './client'
import { compactOf, isoOf, orderKindOf, orderStatusOf, orderTypeOf, sideOf } from './codes'
import { US_EXCHANGES } from './prices'
import { quantity, rowsOf, text, type Row } from './reads'
import { meritzInstant } from './times'

const MARKET_TYPES: readonly (OrderType | 'other')[] = ['market', 'moo', 'moc']
const FRACTIONAL_ORDER = '30'

/** `PLTR.OQ`: the ticker before the last dot and the order exchange of the suffix (`''` for a suffix not in `US_EXCHANGES`). */
function symbolOf(iscd: string): { ticker: string; orderExchange: string } {
  const dot = iscd.lastIndexOf('.')
  if (dot < 0) return { ticker: iscd, orderExchange: '' }
  const suffix = iscd.slice(dot + 1)
  return { ticker: iscd.slice(0, dot), orderExchange: US_EXCHANGES.find((x) => x.priceExchange === suffix)?.orderExchange ?? '' }
}

function historyOrderOf(row: Row): OrderState {
  const type = orderTypeOf(text(row, 'aspr_type_code'))
  const ordered = quantity(row, 'oder_dqty')
  const filled = quantity(row, 'cntg_dqty', '0')
  const original = text(row, 'orgl_oder_no')
  const refusal = text(row, 'ovrs_stck_rfus_reas')
  return {
    ref: { orderNo: text(row, 'oder_no'), orderDate: isoOf(text(row, 'oder_date')) },
    originalOrderNo: original === '' || Number(original) === 0 ? null : original,
    ...symbolOf(text(row, 'iscd')),
    side: sideOf(text(row, 'seln_byov_clcd')),
    type,
    kind: orderKindOf(text(row, 'oder_rctf_cncl_cls_code')),
    shares: ordered.shares,
    filledShares: filled.shares,
    cancelledShares: 0,
    price: MARKET_TYPES.includes(type) ? null : toMyriadthsOrNull(text(row, 'ovrs_stck_oder_prc')),
    avgFillPrice: null,
    filledAmount: 0n,
    fee: null,
    feeParts: null,
    status: orderStatusOf({
      stat: text(row, 'ovrs_stck_oder_stat_cls_code'),
      shares: Number(text(row, 'oder_dqty')),
      filled: Number(text(row, 'cntg_dqty') || '0'),
      cancelled: 0,
      reason: refusal,
    }),
    refusal: refusal === '' ? null : refusal,
    placedAt: text(row, 'oder_exec_ymdh'),
    placedAtMs: meritzInstant(text(row, 'oder_exec_ymdh')),
    fraction: ordered.fraction || filled.fraction || text(row, 'entm_onsl_intg_clcd') === FRACTIONAL_ORDER,
  }
}

/**
 * `GET /trading/v1/overseas/orders/history` over Meritz order dates, both ends included, every side and every fill state.
 * A row has no plain symbol, no fee and no confirmed cancel quantity, so the amendments are folded as `history`.
 */
export async function readOrderHistory(c: MeritzClient, from: ISODate, to: ISODate): Promise<OrderState[]> {
  const query = { oder_sta_date: compactOf(from), oder_fin_date: compactOf(to), cntg_cls_code: '0', seln_byov_clcd: '0' }
  const rows = rowsOf(await c.pages('/trading/v1/overseas/orders/history', query)).map(historyOrderOf)
  return foldAmendments(rows, 'history')
}
