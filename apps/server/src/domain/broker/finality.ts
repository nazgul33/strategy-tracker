import type { ISODate } from '@st/core'
import { etTime, todayEt } from '../ny-time'
import { sessionCloseOf } from '../ib/order-day'
import type { BrokerOrderRow, BrokerOrderType } from './repo-types'

export type Finality = { final: false } | { final: true; status: 'filled' | 'cancelled' | 'refused' | 'expired' }

/** An at-the-close or at-the-open order ends this long after the session close. */
const AT_PRICE_GRACE_MIN = 20
/** Any other order ends at this New York time. */
const DAY_END = '20:00'
const AT_THE_EDGE = new Set<BrokerOrderType>(['loc', 'moc', 'loo', 'moo'])

function plusMinutes(hhmm: string, min: number): string {
  const total = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) + min
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** The New York 'HH:MM' on the trade date at which an unfinished order of the type expires: the close plus 20 minutes for LOC, MOC, LOO and MOO, else 20:00. */
export function expiresAt(type: BrokerOrderType, tradeDate: ISODate): string {
  return AT_THE_EDGE.has(type) ? plusMinutes(sessionCloseOf(tradeDate), AT_PRICE_GRACE_MIN) : DAY_END
}

/** Final when filled, cancelled or refused at Meritz, or expired: dated before New York today, or past `expiresAt` on its own day. */
export function finalityOf(o: Pick<BrokerOrderRow, 'status' | 'shares' | 'filledShares' | 'type' | 'tradeDate'>, nowMs: number): Finality {
  if (o.status === 'filled' || (o.shares > 0 && o.filledShares >= o.shares)) return { final: true, status: 'filled' }
  if (o.status === 'cancelled' || o.status === 'refused' || o.status === 'expired') return { final: true, status: o.status }
  const at = new Date(nowMs)
  const today = todayEt(at)
  if (o.tradeDate < today) return { final: true, status: 'expired' }
  if (o.tradeDate === today && etTime(at) >= expiresAt(o.type, o.tradeDate)) return { final: true, status: 'expired' }
  return { final: false }
}

/** A reservation ends when cancelled, filled, or after its last day. */
export function reservationFinality(r: Pick<BrokerOrderRow, 'status' | 'shares' | 'filledShares' | 'endsOn'>, day: ISODate): Finality {
  if (r.status === 'cancelled') return { final: true, status: 'cancelled' }
  if (r.shares > 0 && r.filledShares >= r.shares) return { final: true, status: 'filled' }
  if (r.endsOn !== null && r.endsOn < day) return { final: true, status: 'expired' }
  return { final: false }
}
