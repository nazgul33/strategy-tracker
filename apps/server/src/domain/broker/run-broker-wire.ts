import { roundDiv } from '@st/core'
import type { BrokerFillRow, BrokerLevel, BrokerOrderRow, BrokerOrderStatus, BrokerOrderType } from './repo-types'

/** The server twin of the web's `RunBrokerDto`; sent through `jsonBig`, so a price in myriadths reaches the client as a string. */
export interface BrokerOrderWire {
  id: number; brokerOrderNo: string | null; tradeDate: string; side: 'buy' | 'sell'; type: BrokerOrderType; price: bigint | null
  shares: number; filledShares: number; status: BrokerOrderStatus; origin: 'app' | 'owner' | 'adopted'
  /** `YYYY-MM-DD HH:MM:SS`, UTC. */
  placedAt: string | null
  /** No run owns the order yet (route `wait` or `none`); this run is one that could. */
  unrouted: boolean
}
export interface BrokerReservationWire {
  id: number; brokerOrderNo: string | null; side: 'buy' | 'sell'; type: BrokerOrderType; price: bigint | null; shares: number; filledShares: number
  startsOn: string | null; endsOn: string | null; status: BrokerOrderStatus
  /** No run owns the reservation yet; this run is one that could. */
  unrouted: boolean
}
export interface BrokerAskWire { orderId: number; brokerOrderNo: string | null; ticker: string; side: 'buy' | 'sell'; filledShares: number; avgPrice: bigint }
export interface RunBrokerWire {
  account: { id: number; nickname: string; platform: string; accountLast4: string }
  level: BrokerLevel
  live: 'up' | 'down' | 'off'
  /** The panel's day: an order of another trading day is shown with its own. */
  day: string
  orders: BrokerOrderWire[]
  reservations: BrokerReservationWire[]
  asks: BrokerAskWire[]
}

const stamp = (ms: number): string => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

export const toOrderWire = (o: BrokerOrderRow, unrouted = false): BrokerOrderWire => ({
  id: o.id, brokerOrderNo: o.brokerOrderNo, tradeDate: o.tradeDate, side: o.side, type: o.type, price: o.price, shares: o.shares,
  filledShares: o.filledShares, status: o.status, origin: o.origin, placedAt: o.placedAt === null ? null : stamp(o.placedAt), unrouted,
})

export const toReservationWire = (o: BrokerOrderRow, unrouted = false): BrokerReservationWire => ({
  id: o.id, brokerOrderNo: o.brokerOrderNo, side: o.side, type: o.type, price: o.price, shares: o.shares, filledShares: o.filledShares,
  startsOn: o.startsOn, endsOn: o.endsOn, status: o.status, unrouted,
})

/** The average fill price, in myriadths, of the stored executions (0 with none). */
export function avgPriceOf(fills: readonly Pick<BrokerFillRow, 'shares' | 'price'>[]): bigint {
  const shares = fills.reduce((n, f) => n + f.shares, 0)
  if (shares === 0) return 0n
  return roundDiv(fills.reduce((sum, f) => sum + f.price * BigInt(f.shares), 0n), BigInt(shares))
}

export const toAskWire = (o: BrokerOrderRow, fills: readonly Pick<BrokerFillRow, 'shares' | 'price'>[]): BrokerAskWire => ({
  orderId: o.id, brokerOrderNo: o.brokerOrderNo, ticker: o.ticker, side: o.side, filledShares: o.filledShares, avgPrice: avgPriceOf(fills),
})
