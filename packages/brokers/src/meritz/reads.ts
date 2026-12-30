import { BrokerError } from '../errors'
import { toMyriadths, toMyriadthsOrNull, toShares } from '../numbers'
import type { Execution, Holding, OrderRef, OrderState, OrderType, ReservationState } from '../types'
import type { ISODate } from '@st/core'
import type { MeritzBody, MeritzClient } from './client'
import { foldAmendments } from './amend'
import { compactOf, isoOf, orderKindOf, orderStatusOf, orderTypeOf, reservationKindOf, reservationTypeOf, sideOf, submitAtOf } from './codes'
import { meritzInstant } from './times'

export type Row = Record<string, unknown>

const HOLDING_KINDS: Record<string, Holding['kind']> = { '1': 'normal', '2': 'fractional', '3': 'loan' }
const MARKET_TYPES: readonly (OrderType | 'other')[] = ['market', 'moo', 'moc']

/** The rows of the pages: an absent `data` is no rows (5820 and 5822 carry none); a `data` that is not an array is a parse error. */
export function rowsOf(bodies: MeritzBody[]): Row[] {
  return bodies.flatMap((b) => {
    if (b.data === undefined || b.data === null) return []
    if (!Array.isArray(b.data)) throw new BrokerError('parse', 'bad-data', `Meritz answered with data that is not a list (rsp_cd ${b.rsp_cd})`)
    return b.data as Row[]
  })
}

/** A field as text; a missing one is the empty text. */
export const text = (row: Row, key: string): string => {
  const v = row[key]
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
}

export const quantity = (row: Row, key: string, whenMissing = '') => toShares(text(row, key) || whenMissing)
export const money = (row: Row, key: string) => toMyriadths(text(row, key))

export async function readCash(c: MeritzClient): Promise<{ usdOrderable: bigint }> {
  const body = await c.get('/trading/v1/overseas/orders/estimate', { intg_marg_iqry_yn: 'N' })
  const usd = rowsOf([body]).find((r) => text(r, 'crcd') === 'USD')
  if (!usd) {
    c.log('cash: no USD row')
    return { usdOrderable: 0n }
  }
  return { usdOrderable: money(usd, 'oder_crnc_oder_able_camt') }
}

export async function readHoldings(c: MeritzClient): Promise<Holding[]> {
  const rows = rowsOf(await c.pages('/accounts/v1/me/overseas/holdings', {}))
  const groups = new Map<string, Holding>()
  for (const row of rows) {
    const code = text(row, 'rmnd_clcd')
    const kind = Object.hasOwn(HOLDING_KINDS, code) ? HOLDING_KINDS[code] : undefined
    if (!kind) {
      c.log(`holdings: skipped a row with rmnd_clcd ${code || 'empty'}`)
      continue
    }
    const ticker = text(row, 'ovrs_stck_symb_iscd')
    const held = quantity(row, 'rmnd_dqty')
    const sellable = quantity(row, 'seln_able_dqty')
    const key = `${ticker}|${kind}`
    const group = groups.get(key) ?? { ticker, orderExchange: text(row, 'ovrs_exch_vndr_idno'), kind, shares: 0, sellable: 0, fraction: false }
    group.shares += held.shares
    group.sellable += sellable.shares
    group.fraction ||= held.fraction || sellable.fraction
    groups.set(key, group)
  }
  return [...groups.values()]
}

export async function readTodayOrders(c: MeritzClient): Promise<OrderState[]> {
  return foldAmendments(rowsOf(await c.pages('/trading/v1/overseas/orders/today', { cntg_cls_code: '0', seln_byov_clcd: '0' })).map(orderOf), 'today')
}

/** Commission (`oder_cfee`) plus local costs (`acpl_oder_cexpn`); the total is null when the row has neither. */
function feeOf(row: Row): Pick<OrderState, 'fee' | 'feeParts'> {
  const commission = toMyriadthsOrNull(text(row, 'oder_cfee'))
  const local = toMyriadthsOrNull(text(row, 'acpl_oder_cexpn'))
  if (commission === null && local === null) return { fee: null, feeParts: null }
  return { fee: (commission ?? 0n) + (local ?? 0n), feeParts: { commission, local } }
}

function orderOf(row: Row): OrderState {
  const type = orderTypeOf(text(row, 'aspr_type_code'))
  const ordered = quantity(row, 'odqt')
  const filled = quantity(row, 'cntg_qty')
  const cancelled = quantity(row, 'cncl_cnfr_qty', '0')
  const original = text(row, 'orgl_oder_no')
  const refusal = text(row, 'ovrs_stck_rfus_reas')
  return {
    ref: { orderNo: text(row, 'oder_no'), orderDate: isoOf(text(row, 'oder_date')) },
    originalOrderNo: original === '' || Number(original) === 0 ? null : original,
    ticker: text(row, 'ovrs_stck_symb_iscd'),
    orderExchange: text(row, 'ovrs_exch_vndr_idno'),
    side: sideOf(text(row, 'seln_byov_clcd')),
    type,
    kind: orderKindOf(text(row, 'oder_rctf_cncl_cls_code')),
    shares: ordered.shares,
    filledShares: filled.shares,
    cancelledShares: cancelled.shares,
    price: MARKET_TYPES.includes(type) ? null : money(row, 'ovrs_stck_oder_prc'),
    avgFillPrice: Number(text(row, 'cntg_qty')) > 0 ? money(row, 'cntg_crnc_prc') : null,
    filledAmount: toMyriadthsOrNull(text(row, 'cntg_camt')) ?? 0n,
    ...feeOf(row),
    // The status reads the quantities with their fractions, so a part of a share left open keeps the order open.
    status: orderStatusOf({
      stat: text(row, 'ovrs_stck_oder_stat_cls_code'),
      shares: Number(text(row, 'odqt')),
      filled: Number(text(row, 'cntg_qty')),
      cancelled: Number(text(row, 'cncl_cnfr_qty') || '0'),
      reason: refusal,
    }),
    refusal: refusal === '' ? null : refusal,
    placedAt: text(row, 'oder_exec_ymdh'),
    placedAtMs: meritzInstant(text(row, 'oder_exec_ymdh')),
    fraction: ordered.fraction || filled.fraction || cancelled.fraction,
  }
}

export async function readExecutions(c: MeritzClient, ref: OrderRef): Promise<Execution[]> {
  const query = { oder_sta_date: compactOf(ref.orderDate), oder_no: ref.orderNo }
  return rowsOf(await c.pages('/trading/v1/overseas/orders/detail', query))
    .filter((r) => Number(text(r, 'cntg_no')) > 0)
    .map((r) => {
      const qty = quantity(r, 'cntg_dqty')
      return {
        execNo: text(r, 'cntg_no'),
        orderNo: ref.orderNo,
        shares: qty.shares,
        price: money(r, 'cntg_crnc_prc'),
        amount: money(r, 'cntg_camt'),
        filledAt: text(r, 'cntg_ymdh'),
        filledAtMs: meritzInstant(text(r, 'cntg_ymdh')),
        fraction: qty.fraction,
      }
    })
}

export async function readReservations(c: MeritzClient, from: ISODate, to: ISODate): Promise<ReservationState[]> {
  const query = {
    iqry_sta_date: compactOf(from),
    iqry_fin_date: compactOf(to),
    seln_byov_clcd: '0',
    iqry_cls_code: '1',
    iqry_idnt_clcd: '0',
    oder_rsev_cls_code: '0',
  }
  return rowsOf(await c.pages('/trading/v1/overseas/reserved-orders', query)).map(reservationOf)
}

function reservationOf(row: Row): ReservationState {
  const type = reservationTypeOf(text(row, 'rsev_aspr_tpcd'))
  const ordered = quantity(row, 'odqt')
  const filled = quantity(row, 'acml_cntg_qty', '0')
  return {
    ref: { reservationNo: text(row, 'rsev_acpt_srno'), date: isoOf(text(row, 'rsev_acpt_date')) },
    ticker: text(row, 'ovrs_stck_symb_iscd'),
    orderExchange: text(row, 'ovrs_exch_vndr_idno'),
    side: sideOf(text(row, 'seln_byov_clcd')),
    type,
    kind: reservationKindOf(text(row, 'oder_rsev_cls_code')),
    submitAt: submitAtOf(text(row, 'oder_rsev_hour_clcd')),
    firstDay: isoOf(text(row, 'oder_sta_date')),
    lastDay: isoOf(text(row, 'oder_fin_date')),
    shares: ordered.shares,
    filledShares: filled.shares,
    price: MARKET_TYPES.includes(type) ? null : money(row, 'ovrs_stck_oder_prc'),
    cancelled: text(row, 'rsev_cncl_yn') === 'Y',
    cancellable: text(row, 'cncl_able_yn') === 'Y',
    fraction: ordered.fraction || filled.fraction,
  }
}
