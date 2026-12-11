import type { IbOrder } from './orders'
import { isTakeProfitLimit, type IbDayPlace, type IbSeen, type IbTakeProfitJudgement } from './take-profit'

export type IbAssumedOutcome = 'filled' | 'not-filled' | 'uncertain' | 'not-placed'
export interface IbAssumedRow {
  order: IbOrder; outcome: IbAssumedOutcome; fillPrice: bigint | null; place: IbDayPlace | null; seen: IbSeen | null
  /** An `uncertain` limit take-profit row whose price the given `high` (the day's, in the day's basis) is at or above; false on every other row and with no high. */
  highReached: boolean
}

const row = (
  order: IbOrder, outcome: IbAssumedOutcome, fillPrice: bigint | null = null, place: IbDayPlace | null = null, seen: IbSeen | null = null,
): IbAssumedRow => ({ order, outcome, fillPrice, place, seen, highReached: false })

/** A null close is a day whose close is not known: a MOC fills with no price, a LOC and a limit sell stay uncertain. */
function assume(order: IbOrder, close: bigint | null, high: bigint | null): IbAssumedRow {
  if (order.remarks.includes('below-range') || order.remarks.includes('above-range')) return row(order, 'not-placed')
  const type = order.type
  switch (type) {
    case 'moc': return row(order, 'filled', close, 'close')
    case 'loc': return assumeLoc(order, close)
    case 'limit': return assumeLimit(order, close, high)
    default: throw new Error(`unknown order type ${type satisfies never}`)
  }
}

function assumeLoc(order: IbOrder, close: bigint | null): IbAssumedRow {
  const price = order.price
  if (price === null) return row(order, 'not-filled')
  if (close === null) return row(order, 'uncertain')
  const reached = order.side === 'buy' ? close <= price : close >= price
  return reached ? row(order, 'filled', close, 'close') : row(order, 'not-filled')
}

function assumeLimit(order: IbOrder, close: bigint | null, high: bigint | null): IbAssumedRow {
  const price = order.price
  if (price === null) return row(order, 'not-filled')
  // The planner sends no limit buy; one is never assumed filled.
  if (order.side === 'buy') return row(order, 'not-filled')
  if (close === null) return row(order, 'uncertain')
  return (high ?? close) >= price
    ? row(order, 'filled', price, 'before-close', high === null ? null : { by: 'day-high' })
    : row(order, 'uncertain')
}

function judged(order: IbOrder, j: IbTakeProfitJudgement): IbAssumedRow {
  return j.outcome === 'filled' ? row(order, 'filled', j.order.price, j.place, j.seen) : row(order, 'uncertain')
}

const withHighReached = (r: IbAssumedRow, high: bigint | null): IbAssumedRow =>
  r.outcome === 'uncertain' && isTakeProfitLimit(r.order) && high !== null && r.order.price !== null && high >= r.order.price
    ? { ...r, highReached: true }
    : r

/**
 * What the close (and the high, when stored) of a day implies for each order sent that day. Rows come back in the order given.
 * A null close (the day's close is not stored) is assumed as `assume` says; the day's own caller never passes one.
 * With a take-profit judgement (from the day's candles) the limit take-profit row is the judgement's; every other row is judged as without.
 * The list handed in must then be `ibJudgedOrders(rows, judgement)`: the judgement applies to the list's one limit take-profit order.
 */
export function ibAssumeDay(orders: readonly IbOrder[], close: bigint | null, high: bigint | null, takeProfit?: IbTakeProfitJudgement | null): IbAssumedRow[] {
  const target = takeProfit ? orders.find(isTakeProfitLimit) : undefined
  const h = close === null ? null : high
  return orders.map((o) => withHighReached(takeProfit && o === target ? judged(o, takeProfit) : assume(o, close, h), h))
}
