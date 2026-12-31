import type { ISODate } from '@st/core'
import { renderIbOrders } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { withRunLock } from '../run-lock'
import { takeSendTurn, type SendTurn } from '../send-turns'
import { bookedTakeProfitShares, logRow, ordersViewOf } from './day-log'
import { partsOfPlan } from './day-plan'
import { readDay } from './plan-input'
import type { IbCycleRow, IbDayLogRepo, IbHoldRepo, IbRunRow } from './repo-types'
import type { IbPlanDeps } from './runs'
import { splitBlockFor } from './split-block'
import { planFor, type IbPlanView } from './view'

/** A day's logged orders message: what its sender takes (`sendIbOrdersFrom`), with the plan and the language of the text. */
export interface IbLoggedDay { logId: number; chunks: string[]; turn: SendTurn; plan: IbPlanView; lang: Lang }
export type IbFixAnswer =
  | ({ outcome: 'fixed'; run: IbRunRow } & IbLoggedDay)
  | { outcome: 'blocked'; run: IbRunRow; cycle: IbCycleRow; plan: IbPlanView }
  /** `already`: a part of the day exists. `inactive`: the run is gone or not active. */
  | { outcome: 'already' | 'cancelled' | 'inactive' }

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

/**
 * Call under the run lock. Plans the run's `day` from its stored price and writes both parts of the plan with the `morning` row, once: a day
 * that has a part or a cancel mark is left alone, and a blocked plan writes nothing. `lang` is read once, right before the text is built.
 * `deps.repos` must not be bound to an open transaction: `ibDayPlanRepo.fix` opens its own.
 * The caller has checked, under the same lock, that the day has no sent row (`SENT_KINDS`): a row written without parts does not stop this
 * call, so for as long as such rows are written, skipping the check sends the day a second message.
 */
export async function fixDayLocked(id: number, day: ISODate, lang: () => Lang, deps: IbPlanDeps): Promise<IbFixAnswer> {
  const { repos } = deps
  const run = await repos.ibRunRepo.get(id)
  if (!run || run.status !== 'active') return { outcome: 'inactive' }
  if (await repos.ibDayCancelRepo.get(id, day)) return { outcome: 'cancelled' }
  if ((await repos.ibDayPlanRepo.forDates(id, [day])).length > 0) return { outcome: 'already' }
  const ref = await repos.ibRefPriceRepo.get(run.ticker, day)
  const { parts, cycle, morning, waiting, waitingClose, days, expectedSplit } = await readDay(repos, run, day)
  const splitPending = (await repos.priceSplitPendingRepo.list(run.ticker)).length > 0
  const splitBlock = splitBlockFor(parts, ref, morning, day, day)
  const plan = planFor(parts, cycle, morning, {
    storedRef: ref, date: day, waiting, waitingClose, expectedSplit, splitBlock, splitPending, assumed: { days, on: day },
  })
  // A plan that is not blocked stands on a stored price (`no-price` otherwise).
  if (plan.blocked !== null || ref === null) return { outcome: 'blocked', run, cycle, plan }
  const language = lang()
  const chunks = renderIbOrders(ordersViewOf(run, cycle, plan, false, bookedTakeProfitShares(parts.fills, day)), language)
  const at = deps.clock?.() ?? deps.now.at
  const logId = await repos.ibDayPlanRepo.fix(partsOfPlan({ runId: id, cycleSeq: cycle.seq, plan, ref, at }), logRow('morning', id, cycle.seq, plan, at, 'both'))
  if (logId === null) return { outcome: 'already' }
  return guardPending(repos, logId, async () => {
    await liftDayHold(repos, id, day)
    return { outcome: 'fixed' as const, run, logId, chunks, turn: takeSendTurn(repos.ibDayLogRepo, id), plan, lang: language }
  })
}

/** `fixDayLocked` under the run lock. It does not look for a sent row either: a caller that may meet one takes the lock, checks and calls `fixDayLocked`. */
export function fixDay(id: number, day: ISODate, lang: () => Lang, deps: IbPlanDeps): Promise<IbFixAnswer> {
  return withRunLock(id, () => fixDayLocked(id, day, lang, deps))
}
