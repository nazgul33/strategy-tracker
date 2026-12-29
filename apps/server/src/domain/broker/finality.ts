import type { ISODate } from '@st/core'
import { etTime, todayEt } from '../ny-time'
import type { BrokerOrderRow } from './repo-types'

export type Finality = { final: false } | { final: true; status: 'filled' | 'cancelled' | 'refused' | 'expired' }

/**
 * The clock's backstop for an order Meritz shows no end for: it ends at this New York time on its trade date, whatever its type, so the
 * 20:10 sweep still reads an at-the-close order.
 */
export const ORDER_EXPIRES_AT = '20:00'

/**
 * Meritz's word comes first: final when it shows the order filled, cancelled, refused or ended (`expired`). Else the clock: expired when
 * dated before New York today, or from `ORDER_EXPIRES_AT` on its own day.
 */
export function finalityOf(o: Pick<BrokerOrderRow, 'status' | 'shares' | 'filledShares' | 'type' | 'tradeDate'>, nowMs: number): Finality {
  if (o.status === 'filled' || (o.shares > 0 && o.filledShares >= o.shares)) return { final: true, status: 'filled' }
  if (o.status === 'cancelled' || o.status === 'refused' || o.status === 'expired') return { final: true, status: o.status }
  const at = new Date(nowMs)
  const today = todayEt(at)
  if (o.tradeDate < today) return { final: true, status: 'expired' }
  if (o.tradeDate === today && etTime(at) >= ORDER_EXPIRES_AT) return { final: true, status: 'expired' }
  return { final: false }
}

/** A reservation ends when cancelled, filled, or after its last day. */
export function reservationFinality(r: Pick<BrokerOrderRow, 'status' | 'shares' | 'filledShares' | 'endsOn'>, day: ISODate): Finality {
  if (r.status === 'cancelled') return { final: true, status: 'cancelled' }
  if (r.shares > 0 && r.filledShares >= r.shares) return { final: true, status: 'filled' }
  if (r.endsOn !== null && r.endsOn < day) return { final: true, status: 'expired' }
  return { final: false }
}
