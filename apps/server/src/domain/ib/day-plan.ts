import type { ISODate } from '@st/core'
import { isTakeProfitLimit, type IbOrder } from '@st/strategies/infinite-buying'
import { orderDto, sameOrders } from './order-wire'
import type { IbDayCancelRow, IbDayPartRow, IbPlanPartName, IbPlanPrice, IbRepos } from './repo-types'
import { ordersOf } from './sent-orders'
import type { IbFixedDay, IbPlanView } from './view-types'

/** An order of the day's `limit` part: the resting limit take-profit. Every other order waits for the close (`close`). */
export const isLimitPart = (o: IbOrder): boolean => isTakeProfitLimit(o)

export function splitOrders(orders: readonly IbOrder[]): { limit: IbOrder[]; close: IbOrder[] } {
  return { limit: orders.filter(isLimitPart), close: orders.filter((o) => !isLimitPart(o)) }
}

/** The close orders, then the limit orders: the engine's own order (the limit take-profit comes last), so `sameOrders` holds against a plan. */
export const unionOrders = (limit: readonly IbOrder[], close: readonly IbOrder[]): IbOrder[] => [...close, ...limit]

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

/** A day as its two parts would store it, from one order list: for a day that has no rows (the simulator's and the fakes'). */
export function storedDayOf(tradeDate: ISODate, cycleSeq: number | null, orders: readonly IbOrder[], fixedAt: number, price: IbPlanPrice | null): IbStoredDay {
  const { limit, close } = splitOrders(orders)
  return { tradeDate, cycleSeq, limit: { orders: limit, price, fixedAt }, close: { orders: close, price, fixedAt }, orders: unionOrders(limit, close) }
}

/** Which parts of a day are fixed, and whether it has its cancel mark. */
export interface IbDayState { limit: boolean; close: boolean; cancelled: boolean }

/**
 * Whether nothing more is to be fixed for the day's close orders: the close part, or the day's cancel mark. A reverse change no longer applies
 * to such a day, and the 04:30 job and the waiting orders' sender neither skip nor fix it.
 */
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

/**
 * The day's stored parts and cancel mark as the run page carries them; null with neither. `against`: the plan the parts are held against
 * (`differsFrom`), null for a run that is not active; a cancelled day is held against none.
 */
export function fixedDayOf(
  rows: readonly IbDayPartRow[], cancel: IbDayCancelRow | null, day: ISODate,
  against: { plan: Pick<IbPlanView, 'blocked' | 'orders'>; cycleSeq: number } | null,
): IbFixedDay | null {
  const own = rows.filter((r) => r.tradeDate === day)
  if (own.length === 0 && cancel === null) return null
  const parts = PARTS.flatMap((part) => {
    const stored = partOf(own.find((r) => r.part === part))
    return stored === null ? [] : [{ part, ...stored }]
  })
  const [stored] = storedDaysOf(own)
  const differs = cancel !== null || against === null || stored === undefined ? [] : differsFrom(stored, against.plan, against.cycleSeq)
  return { date: day, parts, differs, cancelled: cancel?.by ?? null }
}
