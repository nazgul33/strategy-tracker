import type { IbOrder } from './orders'
import { isTakeProfitLimit, type IbDayPlace, type IbSeen, type IbTakeProfitJudgement } from './take-profit'

export type IbAssumedOutcome = 'filled' | 'not-filled' | 'uncertain' | 'not-placed'
export interface IbAssumedRow { order: IbOrder; outcome: IbAssumedOutcome; fillPrice: bigint | null; place: IbDayPlace | null; seen: IbSeen | null }

const row = (
  order: IbOrder, outcome: IbAssumedOutcome, fillPrice: bigint | null = null, place: IbDayPlace | null = null, seen: IbSeen | null = null,
): IbAssumedRow => ({ order, outcome, fillPrice, place, seen })

function assume(order: IbOrder, close: bigint, high: bigint | null): IbAssumedRow {
  if (order.remarks.includes('below-range') || order.remarks.includes('above-range')) return row(order, 'not-placed')
  if (order.type === 'moc') return row(order, 'filled', close, 'close')
  const price = order.price
  if (price === null) return row(order, 'not-filled')
  if (order.type === 'loc') {
    const reached = order.side === 'buy' ? close <= price : close >= price
    return reached ? row(order, 'filled', close, 'close') : row(order, 'not-filled')
  }
  // The planner sends no limit buy; one is never assumed filled.
  if (order.side === 'buy') return row(order, 'not-filled')
  return (high ?? close) >= price
    ? row(order, 'filled', price, 'before-close', high === null ? null : { by: 'day-high' })
    : row(order, 'uncertain')
}

function judged(order: IbOrder, j: IbTakeProfitJudgement): IbAssumedRow {
  return j.outcome === 'filled' ? row(order, 'filled', j.order.price, j.place, j.seen) : row(order, 'uncertain')
}

/**
 * What the close (and the high, when stored) of a day implies for each order sent that day. Rows come back in the order given.
 * With a take-profit judgement (from the day's candles) the limit take-profit row is the judgement's; every other row is judged as without.
 * The list handed in must then be `ibJudgedOrders(rows, judgement)`: the judgement applies to the list's one limit take-profit order.
 */
export function ibAssumeDay(orders: readonly IbOrder[], close: bigint, high: bigint | null, takeProfit?: IbTakeProfitJudgement | null): IbAssumedRow[] {
  const target = takeProfit ? orders.find(isTakeProfitLimit) : undefined
  return orders.map((o) => (takeProfit && o === target ? judged(o, takeProfit) : assume(o, close, high)))
}
