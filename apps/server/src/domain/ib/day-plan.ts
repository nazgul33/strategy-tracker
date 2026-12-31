import { isTakeProfitLimit, type IbOrder } from '@st/strategies/infinite-buying'
import { logRow, wire } from './day-log'
import { orderDto } from './order-wire'
import type { IbRefPriceRow, NewIbDayPart } from './repo-types'
import type { IbPlanView } from './view'

/** An order of the day's `limit` part: the resting limit take-profit. Every other order waits for the close (`close`). */
export const isLimitPart = (o: IbOrder): boolean => isTakeProfitLimit(o)

export function splitOrders(orders: readonly IbOrder[]): { limit: IbOrder[]; close: IbOrder[] } {
  return { limit: orders.filter(isLimitPart), close: orders.filter((o) => !isLimitPart(o)) }
}

/** The close orders, then the limit orders: the engine's own order (the limit take-profit comes last), so `sameOrders` holds against a plan. */
export const unionOrders = (limit: readonly IbOrder[], close: readonly IbOrder[]): IbOrder[] => [...close, ...limit]

/** The two parts of a plan that is not blocked, both on the day's reference price, with the state and explanation `logRow` writes. */
export function partsOfPlan(i: { runId: number; cycleSeq: number; plan: IbPlanView; ref: IbRefPriceRow; at: number }): NewIbDayPart[] {
  const row = logRow('morning', i.runId, i.cycleSeq, i.plan)
  const orders = splitOrders(i.plan.orders)
  return (['limit', 'close'] as const).map((part) => ({
    runId: i.runId, tradeDate: i.plan.date, part, cycleSeq: i.cycleSeq, ordersJson: wire(orders[part].map(orderDto)),
    price: { price: i.ref.price, source: i.ref.source, at: i.ref.pricedAt, candle: null },
    stateJson: row.stateJson, explainJson: row.explainJson, engineVersion: row.engineVersion, fixedAt: i.at,
  }))
}
