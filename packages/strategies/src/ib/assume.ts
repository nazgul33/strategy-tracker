import type { IbOrder } from './orders'

export type IbAssumedOutcome = 'filled' | 'not-filled' | 'uncertain' | 'not-placed'
export interface IbAssumedRow { order: IbOrder; outcome: IbAssumedOutcome; fillPrice: bigint | null }

const row = (order: IbOrder, outcome: IbAssumedOutcome, fillPrice: bigint | null = null): IbAssumedRow => ({ order, outcome, fillPrice })

function assume(order: IbOrder, close: bigint, high: bigint | null): IbAssumedRow {
  if (order.remarks.includes('below-range') || order.remarks.includes('above-range')) return row(order, 'not-placed')
  if (order.type === 'moc') return row(order, 'filled', close)
  const price = order.price
  if (price === null) return row(order, 'not-filled')
  if (order.type === 'loc') {
    const reached = order.side === 'buy' ? close <= price : close >= price
    return reached ? row(order, 'filled', close) : row(order, 'not-filled')
  }
  // The planner sends no limit buy; one is never assumed filled.
  if (order.side === 'buy') return row(order, 'not-filled')
  return (high ?? close) >= price ? row(order, 'filled', price) : row(order, 'uncertain')
}

/** What the close (and the high, when stored) of a day implies for each order sent that day. Rows come back in the order given. */
export function ibAssumeDay(orders: readonly IbOrder[], close: bigint, high: bigint | null): IbAssumedRow[] {
  return orders.map((o) => assume(o, close, high))
}
