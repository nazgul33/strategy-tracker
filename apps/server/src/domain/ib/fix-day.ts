import type { ISODate } from '@st/core'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { renderIbOrders, type IbAgainHead } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { etTime } from '../ny-time'
import { listsToCancel, outOrdersOf, partsUnreadable } from '../orders-out'
import { withRunLock } from '../run-lock'
import { takeSendTurn, type SendTurn } from '../send-turns'
import { openSplitFor, type OpenSplitRepos } from '../split-open'
import { bookedTakeProfitShares, logRow, ordersViewOf, wire } from './day-log'
import { dayStateOf, sameAsDay, splitOrders } from './day-plan'
import { orderDto } from './order-wire'
import { readDay } from './plan-input'
import type { IbCycleRow, IbDayLogRepo, IbDayPartFull, IbHoldRepo, IbRefPriceRow, IbRunRow, NewIbDayPart } from './repo-types'
import { latePrice, noteListFixed, type LateNotices } from './late-price'
import type { IbPlanDeps } from './runs'
import { splitBlockFor } from './split-block'
import { planFor, type IbPlanView } from './view'

/** A day's logged orders message: what its sender takes (`sendIbOrdersFrom`), with the plan and the language of the text. */
export interface IbLoggedDay { logId: number; chunks: string[]; turn: SendTurn; plan: IbPlanView; lang: Lang }
/** What fixing a day reads: the plan's reads and the split pause's, which is asked again under the run lock. */
export interface IbFixDeps extends IbPlanDeps { repos: IbPlanDeps['repos'] & OpenSplitRepos & { notificationRepo: LateNotices } }
export type IbFixAnswer =
  | ({ outcome: 'fixed'; run: IbRunRow } & IbLoggedDay)
  | { outcome: 'blocked'; run: IbRunRow; cycle: IbCycleRow; plan: IbPlanView }
  /**
   * `already`: a part of the day exists. `cancelled`: the day is void and may not be fixed again. `inactive`: the run is gone or not active. `held`: `fixDay`'s caller said the day may not start.
   * `split-open`: a split stops the run and it is not paused (the pause could not be written, or an answer left it active with another split open).
   */
  | { outcome: 'already' | 'cancelled' | 'inactive' | 'held' | 'split-open' }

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

/** Deletes the run's day hold of `day`; call under the run lock right after writing a `morning` or `resend` row dated `day`. */
export function liftDayHold(repos: { ibHoldRepo: Pick<IbHoldRepo, 'removeDayHold'> }, runId: number, day: ISODate): Promise<number> {
  return repos.ibHoldRepo.removeDayHold(runId, day)
}

/**
 * Runs the steps between a `morning` or `resend` row's insert and the return of its send turn. A row is `pending` until its sender writes the
 * delivery, and a throw here leaves no sender: the row is set to `none` (best effort, its own failure only logged), so the day reads
 * undelivered and the next pass sends it again, and the throw goes on.
 */
export async function guardPending<T>(repos: { ibDayLogRepo: Pick<IbDayLogRepo, 'setDelivery'> }, logId: number, steps: () => Promise<T>): Promise<T> {
  try {
    return await steps()
  } catch (e) {
    try {
      await repos.ibDayLogRepo.setDelivery(logId, 'none')
    } catch (e2) {
      console.error('ib orders delivery not written:', { logId, delivery: 'none' }, String(e2))
    }
    throw e
  }
}

/** Whether the new list changes nothing at the broker: one list is to cancel, and it has these orders. */
export const sameAsListed = (lists: readonly (readonly IbDayPartFull[])[], orders: readonly IbOrder[]): boolean =>
  lists.length === 1 && sameAsDay(lists[0]!, orders)

/** The head of a new list of the day: it replaces the newest of `lists` (`listsToCancel`) and says to cancel the orders of all of them. */
export function againHead(
  run: Pick<IbRunRow, 'id' | 'ticker'>, lists: readonly (readonly IbDayPartFull[])[], orders: readonly IbOrder[],
): IbAgainHead {
  return {
    ticker: run.ticker, runId: run.id, replacesAt: etTime(new Date(Math.max(...lists[0]!.map((p) => p.fixedAt)) * 1000)),
    voided: partsUnreadable(lists.flat()) ? null : outOrdersOf(lists), same: sameAsListed(lists, orders),
  }
}

/**
 * Call under the run lock. Plans the run's `day` from its stored price and writes both parts of the plan with the `morning` row, once: a day
 * that has a part or a cancel mark is left alone, unless it may be fixed again (`mayFixAgain`: then the old parts stay as voided ones and the
 * message starts with what it replaces), and a blocked plan or an open split (`openSplitFor`) writes nothing. `lang` is read once, right before the text is built.
 * `deps.repos` must not be bound to an open transaction: `ibDayPlanRepo.fix` opens its own.
 */
export async function fixDayLocked(id: number, day: ISODate, lang: () => Lang, deps: IbFixDeps): Promise<IbFixAnswer> {
  const { repos } = deps
  const run = await repos.ibRunRepo.get(id)
  if (!run || run.status !== 'active') return { outcome: 'inactive' }
  const state = await dayStateOf(repos, id, day, deps.now.time)
  const again = state.cancelled && state.again === 'yes'
  if (state.cancelled && !again) return { outcome: 'cancelled' }
  if (!again && (state.limit || state.close)) return { outcome: 'already' }
  const ref = await repos.ibRefPriceRepo.get(run.ticker, day)
  const { parts, cycle, morning, waiting, waitingClose, days, expectedSplit } = await readDay(repos, run, day)
  const splitPending = (await repos.priceSplitPendingRepo.list(run.ticker)).length > 0
  const splitBlock = splitBlockFor(parts, ref, day, day)
  const plan = planFor(parts, cycle, morning, {
    storedRef: ref, date: day, waiting, waitingClose, expectedSplit, splitBlock, splitPending, assumed: { days, on: day },
  })
  // A plan that is not blocked stands on a stored price (`no-price` otherwise).
  if (plan.blocked !== null || ref === null) return { outcome: 'blocked', run, cycle, plan }
  if ((await openSplitFor(repos, { ...run, strategy: 'ib' }, day)).open !== null) return { outcome: 'split-open' }
  const language = lang()
  const view = ordersViewOf(run, cycle, plan, bookedTakeProfitShares(parts.fills, day))
  const late = await latePrice(repos, run, day, ref.price, parts.corrections)
  const chunks = renderIbOrders({ ...view, late, ...(again ? { again: againHead(run, await listsToCancel(repos, id, day), plan.orders) } : {}) }, language)
  const at = deps.clock?.() ?? deps.now.at
  const written = partsOfPlan({ runId: id, cycleSeq: cycle.seq, plan, ref, at })
  const logId = await repos.ibDayPlanRepo.fix(written, logRow('morning', id, cycle.seq, plan, at, 'both'), { again })
  if (logId === null) return { outcome: 'already' }
  noteListFixed(repos, id, late)
  return guardPending(repos, logId, async () => {
    // The hold stands until the day's close orders are fixed.
    if (written.some((p) => p.part === 'close')) await liftDayHold(repos, id, day)
    return { outcome: 'fixed' as const, run, logId, chunks, turn: takeSendTurn(repos.ibDayLogRepo, id), plan, lang: language }
  })
}

/** `fixDayLocked` under the run lock. `held` is asked first, under the same lock: true writes nothing. */
export function fixDay(id: number, day: ISODate, lang: () => Lang, deps: IbFixDeps, held?: () => Promise<boolean>): Promise<IbFixAnswer> {
  return withRunLock(id, async () => ((await held?.()) ? { outcome: 'held' } : fixDayLocked(id, day, lang, deps)))
}
