import type { ISODate } from '@st/core'
import { isTakeProfitLimit, type IbOrder, type IbOrderKind, type IbOrderType, type IbRemark } from '@st/strategies/infinite-buying'
import type { IbDelivery, IbSentRow } from './repo-types'

/** The log rows that say a day's orders went out, and that carry an orders message: the job's own and a resend. */
export const SENT_KINDS = ['morning', 'resend'] as const

/** One morning or resend row of a day: when it was written (epoch seconds), its cycle number, its orders (null when they cannot be read) and its delivery. */
export interface IbSentDayRow { id: number; sentAt: number; cycleSeq: number | null; orders: IbOrder[] | null; delivery: IbDelivery | null }
/**
 * The orders sent for a day: the newest morning or resend row of that trade date. `orders` is null when the row cannot be read.
 * `rows` is every such row of the day, ascending id, the newest one included.
 */
export interface IbSentOrders { tradeDate: ISODate; cycleSeq: number | null; orders: IbOrder[] | null; rows: IbSentDayRow[] }

// Every value the engine can write; a record, so a value added to the engine's type is missed here at compile time.
const SIDES: Record<IbOrder['side'], true> = { buy: true, sell: true }
const TYPES: Record<IbOrderType, true> = { loc: true, moc: true, limit: true }
const KINDS: Record<IbOrderKind, true> = {
  main: true, average: true, ladder: true, quarter: true, 'take-profit': true, 'reverse-sell': true, 'reverse-buy': true,
}
const REMARKS: Record<IbRemark, true> = { 'above-range': true, 'below-range': true, 'forced-minimum': true, 'big-number': true }

const isOneOf = <K extends string>(known: Record<K, true>, v: unknown): v is K => typeof v === 'string' && Object.hasOwn(known, v)

// A price is logged as the decimal string of bigint myriadths.
const PRICE = /^\d+$/

function parse(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return undefined
  }
}

function orderOf(item: unknown): IbOrder | null {
  if (typeof item !== 'object' || item === null) return null
  const { side, type, kind, price, shares, remarks } = item as Record<string, unknown>
  if (!isOneOf(SIDES, side) || !isOneOf(TYPES, type) || !isOneOf(KINDS, kind)) return null
  if (price !== null && !(typeof price === 'string' && PRICE.test(price))) return null
  // The engine writes a market-on-close order without a price and every other order with one.
  if ((price === null) !== (type === 'moc')) return null
  if (typeof shares !== 'number' || !Number.isInteger(shares) || shares <= 0) return null
  if (!Array.isArray(remarks) || !remarks.every((r): r is IbRemark => isOneOf(REMARKS, r))) return null
  return { side, type, kind, price: price === null ? null : BigInt(price), shares, remarks: [...remarks] }
}

/** Null unless the whole list is what the engine could have written: one order that is not makes the row unreadable. */
export function ordersOf(ordersJson: string): IbOrder[] | null {
  const items = parse(ordersJson)
  if (!Array.isArray(items)) return null
  const orders: IbOrder[] = []
  for (const item of items) {
    const order = orderOf(item)
    if (order === null) return null
    orders.push(order)
  }
  return orders
}

/**
 * What was sent, day by day: of the morning and resend rows given, the newest of each trade date (the highest id) gives the day's
 * orders and cycle number, and every row of the day is listed beside them, ascending id; ascending trade date.
 * The orders are read apart from the cycle number, which the repository reads from the state, and reading never throws.
 */
export function sentOrdersOf(rows: readonly IbSentRow[]): IbSentOrders[] {
  const days = new Map<ISODate, IbSentRow[]>()
  for (const row of rows) days.set(row.tradeDate, [...(days.get(row.tradeDate) ?? []), row])
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([tradeDate, dayRows]) => {
      const byId = dayRows.map((r) => ({ id: r.id, sentAt: r.sentAt, cycleSeq: r.cycleSeq, orders: ordersOf(r.ordersJson), delivery: r.delivery })).sort((a, b) => a.id - b.id)
      const newest = byId.at(-1)!
      return { tradeDate, cycleSeq: newest.cycleSeq, orders: newest.orders, rows: byId }
    })
}

// The order the take-profit judgement is about: the placed limit take-profit (as in `packages/strategies/src/ib/take-profit.ts`).
const placedTakeProfit = (orders: readonly IbOrder[] | null): IbOrder | null =>
  orders?.find((o) => isTakeProfitLimit(o) && o.price !== null && !o.remarks.includes('above-range') && !o.remarks.includes('below-range')) ?? null

/**
 * Since when the newest row's take-profit has been at the broker: the moment of the first row of the unbroken series, ending at the newest, of
 * one cycle number and an equal placed take-profit (side, type, price, shares). A row with no placed take-profit, or that cannot be read, is
 * in no series. `rows`: the day's sent rows, ascending id. Undefined with no series.
 */
export function takeProfitSince(rows: readonly Pick<IbSentDayRow, 'sentAt' | 'cycleSeq' | 'orders'>[]): number | undefined {
  const newest = rows.at(-1)
  const kept = newest && placedTakeProfit(newest.orders)
  if (!newest || !kept) return undefined
  let since = newest.sentAt
  for (const row of [...rows].reverse()) {
    const own = placedTakeProfit(row.orders)
    if (row.cycleSeq !== newest.cycleSeq || own === null || own.side !== kept.side || own.price !== kept.price || own.shares !== kept.shares) break
    since = row.sentAt
  }
  return since
}
