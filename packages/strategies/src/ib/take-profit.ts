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

/** The rows of the newest row's cycle with readable orders, each with its placed take-profit and its window of candles. */
function partsOf(rows: readonly IbSentDay[], bars: readonly IbDayBar[]): Part[] {
  const newest = rows[rows.length - 1]
  if (!newest) return []
  const parts: Part[] = rows
    .filter((r) => r.cycleSeq === newest.cycleSeq && r.orders !== null)
    .map((r) => ({ sentAt: r.sentAt, takeProfit: (r.orders as readonly IbOrder[]).find(placed) ?? null, bars: [] }))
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
 * Null when no row that takes part has a placed limit take-profit.
 */
export function ibJudgeTakeProfit(input: IbJudgeInput): IbTakeProfitJudgement | null {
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
    if (!input.bars.some((c) => c.session === 'regular')) {
      const newestTp = withTp[withTp.length - 1]!.takeProfit!
      if (high >= priceOf(newestTp)) return filled(newestTp, 'before-close', { by: 'day-high' })
    }
  }

  const last = parts[parts.length - 1]!
  if (last.takeProfit) {
    const c = earliestReaching(last.bars, ['post'], priceOf(last.takeProfit))
    if (c) return filled(last.takeProfit, 'after-close', candleSeen(c))
  }

  const uncertain = last.takeProfit ?? withTp[withTp.length - 1]!.takeProfit!
  return { order: uncertain, outcome: 'uncertain', place: null, seen: null }
}

/** The newest row's orders with its take-profit order replaced by the judged one, or the judged one added when the newest row has none. */
export function ibJudgedOrders(rows: readonly IbSentDay[], judgement: IbTakeProfitJudgement | null): IbOrder[] {
  const newest = rows[rows.length - 1]
  if (!newest || newest.orders === null) return []
  const orders = [...newest.orders]
  if (judgement === null) return orders
  const at = orders.findIndex(isTakeProfitLimit)
  if (at >= 0) orders[at] = judgement.order
  else orders.push(judgement.order)
  return orders
}
