import type { ISODate } from '@st/core'
import { orderStatusOf } from '../meritz/codes'
import { meritzInstant } from '../meritz/times'
import type { OrderState, OrderType, ReservationState, Side } from '../types'
import type { FakeBroker } from './fake'

/** The cue functions act as the owner at the broker; the app never places, changes or cancels. */

function todays(b: FakeBroker, orderNo: string): OrderState {
  const o = b.seed.orders?.find((x) => x.ref.orderNo === orderNo)
  if (!o) throw new Error(`fake: no order ${orderNo} today`)
  return o
}

function exchangeOf(b: FakeBroker, ticker: string): string {
  return b.seed.symbols?.[ticker]?.orderExchange ?? ''
}

export function fakeOwnerOrder(b: FakeBroker, o: {
  orderNo: string; orderDate: ISODate; ticker: string; orderExchange?: string; side: Side; type: OrderType
  price: bigint | null; shares: number; placedAt: string
}): OrderState {
  const order: OrderState = {
    ref: { orderNo: o.orderNo, orderDate: o.orderDate }, originalOrderNo: null, ticker: o.ticker,
    orderExchange: o.orderExchange ?? exchangeOf(b, o.ticker), side: o.side, type: o.type, kind: 'new',
    shares: o.shares, filledShares: 0, cancelledShares: 0, price: o.price, avgFillPrice: null, filledAmount: 0n,
    fee: null, feeParts: null, status: 'open', refusal: null,
    placedAt: o.placedAt, placedAtMs: meritzInstant(o.placedAt), fraction: false,
  }
  b.seed.orders = [...(b.seed.orders ?? []), order]
  return order
}

export function fakeOwnerReservation(b: FakeBroker, r: {
  reservationNo: string; date: ISODate; ticker: string; side: Side; type: OrderType
  price: bigint | null; shares: number; firstDay: ISODate; lastDay: ISODate
}): ReservationState {
  const res: ReservationState = {
    ref: { reservationNo: r.reservationNo, date: r.date }, ticker: r.ticker, orderExchange: exchangeOf(b, r.ticker),
    side: r.side, type: r.type, kind: 'period', submitAt: 'open', firstDay: r.firstDay, lastDay: r.lastDay,
    shares: r.shares, filledShares: 0, price: r.price, cancelled: false, cancellable: true, fraction: false,
  }
  b.seed.reservations = [...(b.seed.reservations ?? []), res]
  return res
}

export function fakeFill(
  b: FakeBroker, orderNo: string,
  fills: { execNo: string; shares: number; price: bigint; filledAt: string }[], fee?: bigint,
): void {
  const o = todays(b, orderNo)
  const rows = b.seed.executions ??= {}
  const list = rows[orderNo] ??= []
  for (const f of fills) {
    list.push({
      execNo: f.execNo, orderNo, shares: f.shares, price: f.price, amount: f.price * BigInt(f.shares),
      filledAt: f.filledAt, filledAtMs: meritzInstant(f.filledAt), fraction: false,
    })
    o.filledShares += f.shares
    o.filledAmount += f.price * BigInt(f.shares)
  }
  o.avgFillPrice = o.filledShares > 0 ? o.filledAmount / BigInt(o.filledShares) : null
  if (fee !== undefined) {
    o.fee = fee
    o.feeParts = { commission: fee, local: null }
  }
  o.status = orderStatusOf({ stat: '0', shares: o.shares, filled: o.filledShares, cancelled: o.cancelledShares })
}

export function fakeCancel(b: FakeBroker, orderNo: string): void {
  const o = todays(b, orderNo)
  const rest = o.shares - o.filledShares
  if (rest <= 0) return
  o.cancelledShares = rest
  o.status = 'cancelled'
}

export function fakeRefuse(b: FakeBroker, orderNo: string, reason: string): void {
  const o = todays(b, orderNo)
  o.status = 'refused'
  o.refusal = reason
}

export function fakeRollDay(b: FakeBroker): void {
  const rolled = (b.seed.orders ?? []).map((o): OrderState => ({ ...o, fee: null, feeParts: null }))
  b.seed.history = [...(b.seed.history ?? []), ...rolled]
  b.seed.orders = []
}
