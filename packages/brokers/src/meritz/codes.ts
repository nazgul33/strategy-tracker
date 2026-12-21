import { isIsoDate, type ISODate } from '@st/core'
import { BrokerError } from '../errors'
import type { OrderStatus, OrderType, ReservationState, Side } from '../types'

const ORDER_TYPES: Record<string, OrderType> = { '1': 'market', '2': 'limit', '4': 'loo', '5': 'loc', '6': 'moo', '7': 'moc' }
const RESERVATION_TYPES: Record<string, OrderType> = { '1': 'limit', '2': 'market', '4': 'loo', '5': 'loc', '6': 'moo', '7': 'moc' }
const RESERVATION_KINDS: Record<string, ReservationState['kind']> = { '1': 'normal', '2': 'period-remaining', '3': 'period', '4': 'day' }
const SUBMIT_AT: Record<string, ReservationState['submitAt']> = { '0': 'open', '1': 'close-10', '2': 'close-30', '3': 'open+30' }
const ORDER_KINDS: Record<string, 'new' | 'modify' | 'cancel'> = { '0': 'new', '1': 'modify', '2': 'cancel' }

const own = <T>(table: Record<string, T>, code: string): T | undefined => (Object.hasOwn(table, code) ? table[code] : undefined)

/** `aspr_type_code` of an order row. */
export function orderTypeOf(asprTypeCode: string): OrderType | 'other' {
  return own(ORDER_TYPES, asprTypeCode) ?? 'other'
}

/** `rsev_aspr_tpcd` of a reservation row: limit and market swap places against the order codes. */
export function reservationTypeOf(rsevAsprTpcd: string): OrderType | 'other' {
  return own(RESERVATION_TYPES, rsevAsprTpcd) ?? 'other'
}

export function sideOf(selnByovClcd: string): Side {
  if (selnByovClcd === '1') return 'sell'
  if (selnByovClcd === '2') return 'buy'
  throw new BrokerError('parse', 'bad-side')
}

/** `oder_rctf_cncl_cls_code`: whether a row is the order itself, a modify or a cancel. */
export function orderKindOf(code: string): 'new' | 'modify' | 'cancel' {
  const kind = own(ORDER_KINDS, code)
  if (!kind) throw new BrokerError('parse', 'bad-kind')
  return kind
}

export function reservationKindOf(code: string): ReservationState['kind'] {
  return own(RESERVATION_KINDS, code) ?? 'other'
}

export function submitAtOf(code: string): ReservationState['submitAt'] {
  return own(SUBMIT_AT, code) ?? 'other'
}

/** The rules run in order: a refused stat, an auto-cancel, a confirmed cancel, all filled (shares above 0), some filled, then open. */
export function orderStatusOf(r: { stat: string; shares: number; filled: number; cancelled: number }): OrderStatus {
  if (r.stat === '1' || r.stat === '2' || r.stat === '4') return 'refused'
  if (r.stat === '3') return 'cancelled'
  if (r.cancelled > 0) return 'cancelled'
  if (r.shares > 0 && r.filled === r.shares) return 'filled'
  if (r.filled > 0) return 'partly'
  return 'open'
}

export function isoOf(yyyymmdd: string): ISODate {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(yyyymmdd)
  const iso = m ? `${m[1]}-${m[2]}-${m[3]}` : ''
  if (!isIsoDate(iso)) throw new BrokerError('parse', 'bad-date')
  return iso
}

export function compactOf(d: ISODate): string {
  return d.replaceAll('-', '')
}
