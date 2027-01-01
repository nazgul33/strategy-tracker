import type { IbOrder } from './orders'

export type IbSession = 'pre' | 'regular' | 'post'
export type IbDayPlace = 'before-close' | 'close' | 'after-close'
/** A stored 30-minute candle of the day; `high` in the day's own share basis. */
export interface IbDayBar { startAt: number; session: IbSession; high: bigint }
export type IbSeen = { by: 'candle'; startAt: number; session: IbSession } | { by: 'day-high' }
export interface IbTakeProfitJudgement {
  order: IbOrder
  outcome: 'filled' | 'uncertain'
  place: 'before-close' | 'after-close' | null
  seen: IbSeen | null
}
export interface IbJudgeInput {
  /** The day's limit part: when it was fixed (epoch seconds) and its orders. */
  limit: { fixedAt: number; orders: readonly IbOrder[] }
  bars: readonly IbDayBar[]
  /** The daily bar's high in the day's basis; null when the day's close is not stored or no high is. */
  high: bigint | null
  /** Epoch seconds of 09:30 New York of the day. */
  regularOpenAt: number
}

const CANDLE_SECONDS = 1800

/** The order that a take-profit judgement is about: a limit order of kind take-profit, placed or not. */
export const isTakeProfitLimit = (o: IbOrder): boolean => o.kind === 'take-profit' && o.type === 'limit'

/** A take-profit limit order that was at the broker: it has a price and is inside the accepted price range. */
export const isPlacedTakeProfitLimit = (o: IbOrder): boolean =>
  isTakeProfitLimit(o) && o.price !== null && !o.remarks.includes('above-range') && !o.remarks.includes('below-range')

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
 * Whether the limit part's take-profit was reached while its order was at the broker, before or after the close, and what showed it.
 * The window is every candle of the day that ends after `fixedAt`. The daily high counts when the part was fixed before 09:30, or when
 * no regular candle is stored at all. Null when the part has no placed limit take-profit.
 */
export function ibJudgeTakeProfit(input: IbJudgeInput): IbTakeProfitJudgement | null {
  const { fixedAt, orders } = input.limit
  const order = orders.find(isPlacedTakeProfitLimit)
  if (!order) return null
  const price = order.price as bigint
  const bars = input.bars.filter((c) => fixedAt < c.startAt + CANDLE_SECONDS)
  const filled = (place: 'before-close' | 'after-close', seen: IbSeen): IbTakeProfitJudgement => ({ order, outcome: 'filled', place, seen })

  const before = earliestReaching(bars, ['pre', 'regular'], price)
  if (before) return filled('before-close', candleSeen(before))
  const highCounts = fixedAt < input.regularOpenAt || !input.bars.some((c) => c.session === 'regular')
  if (highCounts && input.high !== null && input.high >= price) return filled('before-close', { by: 'day-high' })
  const after = earliestReaching(bars, ['post'], price)
  if (after) return filled('after-close', candleSeen(after))
  return { order, outcome: 'uncertain', place: null, seen: null }
}
