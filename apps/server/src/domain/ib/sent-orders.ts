import { isPlacedTakeProfitLimit, type IbOrder, type IbOrderKind, type IbOrderType, type IbRemark } from '@st/strategies/infinite-buying'
import type { IbLogKind } from './repo-types'

/** The log rows that say a day's orders went out, and that carry an orders message: the job's own and a resend. */
export const SENT_KINDS = ['morning', 'resend'] as const

/** Whether a log row of `kind` is one of `SENT_KINDS`. */
export const isSentKind = (kind: IbLogKind): kind is (typeof SENT_KINDS)[number] => (SENT_KINDS as readonly string[]).includes(kind)

/** Whether a log row of `kind` only tells something about a day's orders and carries none: the plain notice's and a cancel's. */
export const isNoticeKind = (kind: IbLogKind): boolean => kind === 'changed' || kind === 'cancelled'

/** A sent row of a day as `takeProfitSince` reads it: when it was written (epoch seconds), its cycle number and its orders (null when they cannot be read). */
export interface IbSentMoment { sentAt: number; cycleSeq: number | null; orders: IbOrder[] | null }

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

const placedTakeProfit = (orders: readonly IbOrder[] | null): IbOrder | null => orders?.find(isPlacedTakeProfitLimit) ?? null

/**
 * Since when the newest row's take-profit has been at the broker: the moment of the first row of the unbroken series, ending at the newest, of
 * one cycle number and an equal placed take-profit (side, type, price, shares). A row with no placed take-profit, or that cannot be read, is
 * in no series. `rows`: the day's sent rows, ascending id. Undefined with no series.
 */
export function takeProfitSince(rows: readonly IbSentMoment[]): number | undefined {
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
