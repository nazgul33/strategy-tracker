import type { ISODate } from '@st/core'
import { renderIbOrders } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { withRunLock } from '../run-lock'
import { takeSendTurn, type SendTurn } from '../send-turns'
import { assumption } from './assumed'
import { bookedTakeProfitShares, logRow, ordersViewOf } from './day-log'
import { guardPending, liftDayHold } from './fix-day'
import type { IbParts } from './load'
import type { IbCycleRow, IbRunRow } from './repo-types'
import { readForPlan, type IbPlanDeps } from './runs'
import { planFor, sentAgainst, type IbPlanView } from './view'

export interface OrderDayPlan { parts: IbParts; cycle: IbCycleRow; plan: IbPlanView }

/**
 * True while the provider's split of the run's ticker is reported and not recorded: the stored prices are still on the old basis, so
 * nothing is sent until the split is recorded. The order day's plan is blocked `split-pending` then (`readForPlan`), so this is the
 * second line of defence: a read of the pending rows made before the plan is read, under the same lock.
 */
const splitPendingFor = async (run: IbRunRow, deps: IbPlanDeps): Promise<boolean> => (await deps.repos.priceSplitPendingRepo.list(run.ticker)).length > 0

/** Inside the run lock: the order day's plan as the run page shows it, with what it was read from. */
export async function orderDayPlan(run: IbRunRow, deps: IbPlanDeps): Promise<OrderDayPlan> {
  const { parts, cycle, morning, waiting, waitingClose, target, expectedSplit, storedRef, splitBlock, splitPending } = await readForPlan(run, deps)
  const plan = planFor(parts, cycle, morning, {
    storedRef, date: target, waiting, waitingClose, expectedSplit, splitBlock, splitPending, assumed: { days: assumption(parts, cycle), on: target },
  })
  return { parts, cycle, plan }
}

export interface IbResendOpts {
  /** Orders are only ever replaced, never sent first: a plan against which nothing was sent for its day answers null. */
  onlyReplace?: boolean
}

/** True when some sent row of `day` has delivery `telegram`, `web`, `pending` or null: orders the owner may have got, which a replacement names. */
export function reachedOwner(parts: IbParts, day: ISODate): boolean {
  return (parts.sent.find((s) => s.tradeDate === day)?.rows ?? []).some((r) => r.delivery !== 'none')
}

/** Whether a plan replaces orders the owner may hold: it is not the sent ones and one of the day's sent rows may have reached them. */
const replacesReached = (parts: IbParts, plan: IbPlanView): boolean => sentAgainst(parts, plan) === 'differs' && reachedOwner(parts, plan.date)

/**
 * Writes the `resend` row of a plan that is not blocked, lifting the day hold of its day, and answers the Telegram text, which says that the
 * orders replace the ones sent earlier that day when that is what they do.
 * The answer carries the message's send turn, taken right after the row is written (`takeSendTurn`): the sender waits for it after the
 * lock and marks it done in a `finally` (`sendIbOrders` does both).
 */
async function logPlan(
  { parts, cycle, plan }: OrderDayPlan, replacesSent: boolean, lang: Lang, deps: IbPlanDeps,
): Promise<{ logId: number; chunks: string[]; turn: SendTurn }> {
  const chunks = renderIbOrders(ordersViewOf(parts.run, cycle, plan, replacesSent, bookedTakeProfitShares(parts.fills, plan.date)), lang)
  // The moment of the insert, never earlier than the day's newest sent row: rows of one day ascend in moment with their ids.
  const newest = Math.max(0, ...(parts.sent.find((s) => s.tradeDate === plan.date)?.rows ?? []).map((r) => r.sentAt))
  const at = Math.max(deps.clock?.() ?? deps.now.at, newest)
  const logId = await deps.repos.ibDayLogRepo.insert(logRow('resend', parts.run.id, cycle.seq, plan, at))
  return guardPending(deps.repos, logId, async () => {
    await liftDayHold(deps.repos, parts.run.id, plan.date)
    return { logId, chunks, turn: takeSendTurn(deps.repos.ibDayLogRepo, parts.run.id) }
  })
}

/**
 * The order day's orders, logged as a `resend` row, when they differ from the ones last sent for that day, or none were sent. Null
 * otherwise, and for a blocked plan (one with no price of the day stored is blocked `no-price`); nothing is written then, nor while a split
 * of the run's ticker is pending.
 * `chunks` is the Telegram text, to be sent after the lock is released, `plan` what its buttons are built from and `turn` the send turn
 * of the message (a caller that logs and does not send calls `turn.done()` at once).
 * Like every read of the run it first freezes the next cycle when the last one has ended; a caller that has just written has done that.
 * `onlyReplace`: orders are only ever replaced, never sent first: a plan against which nothing was sent for its day answers null too.
 */
export function resendIfChanged(
  run: IbRunRow, lang: Lang, deps: IbPlanDeps, opts: IbResendOpts = {},
): Promise<{ logId: number; chunks: string[]; turn: SendTurn; plan: IbPlanView } | null> {
  return withRunLock(run.id, async () => {
    if (await splitPendingFor(run, deps)) return null
    const read = await orderDayPlan(run, deps)
    if (read.plan.blocked !== null) return null
    const sent = sentAgainst(read.parts, read.plan)
    if (sent === 'same' || (sent === 'none' && opts.onlyReplace === true)) return null
    return { ...(await logPlan(read, replacesReached(read.parts, read.plan), lang, deps)), plan: read.plan }
  })
}

/**
 * The order day's plan when it waits to be settled (`unsettled`: the cycle looks ended on an assumption) while orders were sent for that day,
 * those orders being out at the broker; null for any other plan. Read inside the run lock, as `resendIfChanged` reads it.
 */
export function unsettledWithSent(run: IbRunRow, deps: IbPlanDeps): Promise<IbPlanView | null> {
  return withRunLock(run.id, async () => {
    const read = await orderDayPlan(run, deps)
    return read.plan.blocked === 'unsettled' && sentAgainst(read.parts, read.plan) !== 'none' ? read.plan : null
  })
}
