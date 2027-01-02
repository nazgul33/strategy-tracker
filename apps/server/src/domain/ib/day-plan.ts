import type { ISODate } from '@st/core'
import { isTakeProfitLimit, type IbOrder } from '@st/strategies/infinite-buying'
import type { SplitEventRepo } from '../run-split-types'
import { near } from '../split-calendar'
import { orderDto, sameOrders } from './order-wire'
import type { IbDayCancelRow, IbDayPartRow, IbPlanPartName, IbPlanPrice, IbRepos } from './repo-types'
import { ordersOf } from './sent-orders'
import { sessionCloseOf } from './session-close'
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

/** Whether a day that has a cancel mark may be fixed a second time; `fill`: only a fill of the day stops it. */
export type IbFixAgain = 'yes' | 'fill' | 'no'
/** Which parts of a day are fixed, whether it has its cancel mark, and `mayFixAgain`'s answer ('no' without a mark). */
export interface IbDayState { limit: boolean; close: boolean; cancelled: boolean; again: IbFixAgain }

export type IbAgainRepos = Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo' | 'ibRunRepo' | 'ibFillRepo' | 'ibPendingRepo'>
  & { splitEventRepo: Pick<SplitEventRepo, 'listForRun'> }

/**
 * Only reads. `no` unless the day was voided by a split, every event `near` that split's day is closed and there is one, the run is active and
 * the day's close (`sessionCloseOf`) is still ahead of `time` (New York HH:MM). Then `fill` while a fill of the day is booked or waits in
 * Pending, as the books miss it, else `yes`.
 */
export async function mayFixAgain(repos: IbAgainRepos, runId: number, day: ISODate, time: string): Promise<IbFixAgain> {
  const mark = await repos.ibDayCancelRepo.get(runId, day)
  if (mark?.by.cause !== 'split' || time >= sessionCloseOf(day)) return 'no'
  const { splitOn } = mark.by
  const events = (await repos.splitEventRepo.listForRun(runId)).filter((e) => near(e.effectiveOn, splitOn))
  if (events.length === 0 || events.some((e) => e.closedAt === null)) return 'no'
  if ((await repos.ibRunRepo.get(runId))?.status !== 'active') return 'no'
  const [booked, waiting] = await Promise.all([repos.ibFillRepo.listForRun(runId), repos.ibPendingRepo.listForRun(runId, 'pending')])
  return [...booked, ...waiting].some((f) => f.filledOn === day) ? 'fill' : 'yes'
}

/**
 * Whether nothing more is to be fixed for the day's close orders: the close part, or a cancel mark of a day that may not be fixed again. A
 * reverse change no longer applies to such a day, and the 04:30 job and the waiting orders' sender neither skip nor fix it.
 */
export const closeFixedOf = (s: IbDayState): boolean => (s.close && !s.cancelled) || (s.cancelled && s.again !== 'yes')

export async function dayStateOf(repos: IbAgainRepos, runId: number, day: ISODate, time: string): Promise<IbDayState> {
  const [rows, mark] = await Promise.all([repos.ibDayPlanRepo.forDates(runId, [day]), repos.ibDayCancelRepo.get(runId, day)])
  return {
    limit: rows.some((r) => r.part === 'limit'), close: rows.some((r) => r.part === 'close'), cancelled: mark !== null,
    again: mark === null ? 'no' : await mayFixAgain(repos, runId, day, time),
  }
}

/** Whether `orders` are the orders of the stored parts of one day; not when one of them cannot be read. */
export function sameAsDay(parts: readonly IbDayPartRow[], orders: readonly IbOrder[]): boolean {
  const stored = storedDaysOf(parts)[0]?.orders
  return stored != null && sameOrders(stored.map(orderDto), orders.map(orderDto))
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
