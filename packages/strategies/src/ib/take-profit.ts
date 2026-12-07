import type { IbOrder } from './orders'

export type IbSession = 'pre' | 'regular' | 'post'
export type IbDayPlace = 'before-close' | 'close' | 'after-close'
/** A stored 30-minute candle of the day; `high` in the day's own share basis. */
export interface IbDayBar { startAt: number; session: IbSession; high: bigint }
/** A sent row of the day, ascending; `orders` null for a row that cannot be read. */
export interface IbSentDay { sentAt: number; cycleSeq: number | null; orders: readonly IbOrder[] | null }
export type IbSeen = { by: 'candle'; startAt: number; session: IbSession } | { by: 'day-high' }
export interface IbTakeProfitJudgement {
  order: IbOrder
  outcome: 'filled' | 'uncertain'
  place: 'before-close' | 'after-close' | null
  seen: IbSeen | null
}
export interface IbJudgeInput {
  /** The sent rows of the day, ascending by `sentAt` (the list's order breaks ties): the later row in the list is the one at the broker. */
  rows: readonly IbSentDay[]
  bars: readonly IbDayBar[]
  /** The daily bar's high in the day's basis; null when the day's close is not stored or no high is. */
  high: bigint | null
  /** Epoch seconds of 09:30 New York of the day. */
  regularOpenAt: number
}

const CANDLE_SECONDS = 1800

/** The order that a take-profit judgement is about: a limit order of kind take-profit, placed or not. */
export const isTakeProfitLimit = (o: IbOrder): boolean => o.kind === 'take-profit' && o.type === 'limit'

const placed = (o: IbOrder): boolean =>
  isTakeProfitLimit(o) && o.price !== null && !o.remarks.includes('above-range') && !o.remarks.includes('below-range')

interface Part { sentAt: number; takeProfit: IbOrder | null; bars: IbDayBar[] }

const priceOf = (o: IbOrder): bigint => o.price as bigint

/**
 * The rows of the newest row's cycle, each with its placed take-profit and its window of candles. A row whose orders cannot be read
 * was still sent and replaced what was at the broker: it takes part with no take-profit and closes the window before it. So does a
 * row whose cycle number cannot be read (its state is damaged) when the newest row's is known: it is never a row of another cycle.
 * Consecutive rows with an equal placed take-profit (side, type, price, shares) are one part: the first row's moment, the union of their
 * windows, the later row's order (the one at the broker).
 */
function partsOf(rows: readonly IbSentDay[], bars: readonly IbDayBar[]): Part[] {
  const newest = rows[rows.length - 1]
  if (!newest) return []
  const unknownCycle = (r: IbSentDay): boolean => newest.cycleSeq !== null && r.cycleSeq === null
  const parts: Part[] = rows
    .filter((r) => r.cycleSeq === newest.cycleSeq || unknownCycle(r))
    .map((r) => ({ sentAt: r.sentAt, takeProfit: unknownCycle(r) ? null : r.orders?.find(placed) ?? null, bars: [] }))
  const folded: Part[] = []
  for (const p of parts) {
    const last = folded[folded.length - 1]
    if (last && last.takeProfit && p.takeProfit && sameTakeProfit(last.takeProfit, p.takeProfit)) last.takeProfit = p.takeProfit
    else folded.push(p)
  }
  return dealt(folded, bars)
}

const sameTakeProfit = (a: IbOrder, b: IbOrder): boolean =>
  a.side === b.side && a.type === b.type && a.price === b.price && a.shares === b.shares

function dealt(parts: Part[], bars: readonly IbDayBar[]): Part[] {
  for (const c of bars) {
    let owner = -1
    parts.forEach((p, i) => { if (p.sentAt < c.startAt + CANDLE_SECONDS) owner = i })
    if (owner >= 0) parts[owner]!.bars.push(c)
  }
  return parts
}

function earliestReaching(bars: readonly IbDayBar[], sessions: readonly IbSession[], price: bigint): IbDayBar | null {
  let found: IbDayBar | null = null
  for (const c of bars) {
    if (!sessions.includes(c.session) || c.high < price) continue
    if (found === null || c.startAt < found.startAt) found = c
  }
  return found
}

const candleSeen = (c: IbDayBar): IbSeen => ({ by: 'candle', startAt: c.startAt, session: c.session })

/**
 * Which sent row's take-profit was at the broker when its price was reached, before or after the close, and which candle showed it.
 * An uncertain judgement is only ever about the newest row's own placed limit take-profit. Null when the newest row cannot be read,
 * or when no row that takes part has a placed limit take-profit, or when the newest row has none and no earlier row's was reached.
 */
export function ibJudgeTakeProfit(input: IbJudgeInput): IbTakeProfitJudgement | null {
  const newestRow = input.rows[input.rows.length - 1]
  if (!newestRow || newestRow.orders === null) return null
  const parts = partsOf(input.rows, input.bars)
  const withTp = parts.filter((p) => p.takeProfit !== null)
  if (withTp.length === 0) return null
  const filled = (order: IbOrder, place: 'before-close' | 'after-close', seen: IbSeen): IbTakeProfitJudgement =>
    ({ order, outcome: 'filled', place, seen })

  for (const p of withTp) {
    const c = earliestReaching(p.bars, ['pre', 'regular'], priceOf(p.takeProfit!))
    if (c) return filled(p.takeProfit!, 'before-close', candleSeen(c))
  }

  const high = input.high
  if (high !== null) {
    const only = parts.length === 1 ? parts[0]! : null
    if (only && only.takeProfit && only.sentAt < input.regularOpenAt && high >= priceOf(only.takeProfit)) {
      return filled(only.takeProfit, 'before-close', { by: 'day-high' })
    }
    const own = parts[parts.length - 1]!.takeProfit
    if (own && !input.bars.some((c) => c.session === 'regular') && high >= priceOf(own)) {
      return filled(own, 'before-close', { by: 'day-high' })
    }
  }

  const last = parts[parts.length - 1]!
  if (!last.takeProfit) return null
  const c = earliestReaching(last.bars, ['post'], priceOf(last.takeProfit))
  if (c) return filled(last.takeProfit, 'after-close', candleSeen(c))
  return { order: last.takeProfit, outcome: 'uncertain', place: null, seen: null }
}

/**
 * The newest row's orders (`rows` ascending, as for `ibJudgeTakeProfit`), unchanged, except when an earlier row's take-profit was reached:
 * then every take-profit order of the newest row, of any type and with any remark, is removed and the judged order takes the place of the
 * first one removed (the end of the list when there was none). A judged list has at most one take-profit order.
 */
export function ibJudgedOrders(rows: readonly IbSentDay[], judgement: IbTakeProfitJudgement | null): IbOrder[] {
  const newest = rows[rows.length - 1]
  if (!newest || newest.orders === null) return []
  const orders = [...newest.orders]
  if (judgement === null || judgement.outcome !== 'filled' || newest.orders.find(placed) === judgement.order) return orders
  const at = orders.findIndex((o) => o.kind === 'take-profit')
  const kept = orders.filter((o) => o.kind !== 'take-profit')
  kept.splice(at >= 0 ? at : kept.length, 0, judgement.order)
  return kept
}
