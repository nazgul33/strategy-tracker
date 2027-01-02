import { roundDiv } from '@st/core/money'

/** An order the owner may have at the broker. */
export interface OutOrder {
  side: 'buy' | 'sell'; type: 'loc' | 'limit' | 'market' | 'stop'; shares: number; price: bigint | null
  /** In the terms after the split; null without a ratio, after "No split", and when less than one share is left. */
  then: { shares: number; price: bigint | null } | null
}
export interface TodayFill { side: 'buy' | 'sell'; shares: number; price: bigint; waiting: boolean }
/**
 * `split-open`: a split is open for the run. `blocked`: no new orders go out, and the run page says what there is (IB: the day's state; MR:
 * a row of today he cancelled by hand, or marked filled at the broker). `no-more-passes`:
 * IB has no price of today and its last pass is over. `ladder-stands` (VR): no new ladder of this cycle goes out, and what he has of it stands.
 */
export type NoOrdersWhy =
  | 'after-close' | 'not-trading' | 'before-morning' | 'no-price' | 'no-more-passes' | 'no-close' | 'prices-pending' | 'deleted-fills'
  | 'already-out' | 'own-pause' | 'step-due' | 'split-open' | 'blocked' | 'ladder-stands' | 'inactive' | 'failed'
/** What became of today's orders after an answer or a Resume. */
export type TodayAnswer =
  | { kind: 'sent'; same: boolean }                        // same: "Nothing changed. Place again only what you cancelled."
  | { kind: 'none'; why: NoOrdersWhy }
  | { kind: 'fill'; fills: TodayFill[]; voided: OutOrder[]; numerator: number | null; denominator: number | null }

const CENT = 100n

/** Each order with its figures after the split: shares times the ratio, rounded down, and the price divided by it, to the cent. */
export function scaleOrders(orders: readonly OutOrder[], ratio: { numerator: number; denominator: number } | null): OutOrder[] {
  return orders.map((order) => {
    if (ratio === null) return { ...order, then: null }
    const numerator = BigInt(ratio.numerator)
    const denominator = BigInt(ratio.denominator)
    const shares = Number((BigInt(order.shares) * numerator) / denominator)
    if (shares < 1) return { ...order, then: null }
    return { ...order, then: { shares, price: order.price === null ? null : roundDiv(order.price * denominator, numerator * CENT) * CENT } }
  })
}
