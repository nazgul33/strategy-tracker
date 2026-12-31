import type { ISODate } from '@st/core'
import { isTakeProfitLimit, type IbOrder } from '@st/strategies/infinite-buying'
import { logRow, wire } from './day-log'
import { orderDto, sameOrders } from './order-wire'
import type { IbDayPartRow, IbPlanPartName, IbPlanPrice, IbRefPriceRow, IbRepos, NewIbDayPart } from './repo-types'
import { ordersOf } from './sent-orders'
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

export interface IbStoredPart { orders: IbOrder[] | null; price: IbPlanPrice | null; fixedAt: number }
/** `orders`: the union (`unionOrders`); null when a part that exists cannot be read. */
export interface IbStoredDay { tradeDate: ISODate; cycleSeq: number | null; limit: IbStoredPart | null; close: IbStoredPart | null; orders: IbOrder[] | null }

const partOf = (r: IbDayPartRow | undefined): IbStoredPart | null => (r === undefined ? null : { orders: ordersOf(r.ordersJson), price: r.price, fixedAt: r.fixedAt })

/** Ascending trade date; the days of `cancelled` are left out. */
export function storedDaysOf(rows: readonly IbDayPartRow[], cancelled: readonly ISODate[] = []): IbStoredDay[] {
  const dates = [...new Set(rows.map((r) => r.tradeDate))].filter((d) => !cancelled.includes(d)).sort()
  return dates.map((tradeDate) => {
    const own = rows.filter((r) => r.tradeDate === tradeDate)
    const newest = [...own].sort((a, b) => a.fixedAt - b.fixedAt || a.id - b.id).at(-1)!
    const limit = partOf(own.find((r) => r.part === 'limit'))
    const close = partOf(own.find((r) => r.part === 'close'))
    const unreadable = [limit, close].some((p) => p !== null && p.orders === null)
    return { tradeDate, cycleSeq: newest.cycleSeq, limit, close, orders: unreadable ? null : unionOrders(limit?.orders ?? [], close?.orders ?? []) }
  })
}

/** Which parts of a day are fixed, and whether it has its cancel mark. */
export interface IbDayState { limit: boolean; close: boolean; cancelled: boolean }

/** Whether the day's close orders are fixed, so that a reverse change no longer applies to it: the close part, or the day's cancel mark. */
export const closeFixedOf = (s: IbDayState): boolean => s.close || s.cancelled

export async function dayStateOf(repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo'>, runId: number, day: ISODate): Promise<IbDayState> {
  const [rows, mark] = await Promise.all([repos.ibDayPlanRepo.forDates(runId, [day]), repos.ibDayCancelRepo.get(runId, day)])
  return { limit: rows.some((r) => r.part === 'limit'), close: rows.some((r) => r.part === 'close'), cancelled: mark !== null }
}

const PARTS = ['limit', 'close'] as const

/** The fixed parts whose orders are not the plan's part of the same name (an unreadable part differs). */
export function dayAgainst(day: IbStoredDay, planOrders: readonly IbOrder[]): IbPlanPartName[] {
  const planned = splitOrders(planOrders)
  return PARTS.filter((name) => {
    const part = day[name]
    return part !== null && (part.orders === null || !sameOrders(part.orders.map(orderDto), planned[name].map(orderDto)))
  })
}

/**
 * The cycle of the day's orders looks finished: the plan is of another cycle than the day names (a day with no number names none), or is blocked
 * `unsettled` or `no-funds`.
 */
export const looksFinished = (day: Pick<IbStoredDay, 'cycleSeq'>, plan: Pick<IbPlanView, 'blocked'>, cycleSeq: number): boolean =>
  (day.cycleSeq !== null && day.cycleSeq !== cycleSeq) || plan.blocked === 'unsettled' || plan.blocked === 'no-funds'

/**
 * The one rule of "the orders sent no longer match", for the notice, the cancel and the run page: every fixed part when the cycle looks finished
 * (`looksFinished`); none for any other block; else `dayAgainst`.
 */
export function differsFrom(day: IbStoredDay, plan: Pick<IbPlanView, 'blocked' | 'orders'>, cycleSeq: number): IbPlanPartName[] {
  if (looksFinished(day, plan, cycleSeq)) return PARTS.filter((name) => day[name] !== null)
  return plan.blocked === null ? dayAgainst(day, plan.orders) : []
}
