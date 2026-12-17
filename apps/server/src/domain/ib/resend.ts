import type { ISODate } from '@st/core'
import { renderIbOrders } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { withRunLock } from '../run-lock'
import { takeSendTurn, type SendTurn } from '../send-turns'
import { assumption } from './assumed'
import type { IbAssumedDayView } from './assumed-views'
import { bookedTakeProfitShares, logRow, ordersViewOf } from './day-log'
import { dayDelivery } from './delivery'
import { withTexts } from './day-log-read'
import type { IbParts } from './load'
import { orderDto, sameOrders } from './order-wire'
import { MORNING_PASS_AT } from './order-day'
import type { IbCycleRow, IbDayLogRepo, IbDayLogRow, IbHoldRepo, IbRunRow } from './repo-types'
import { readForPlan, type IbPlanDeps } from './runs'
import { SENT_KINDS } from './sent-orders'
import type { IbAssumedSplitView } from './split-views'
import { planFor, sentAgainst, type IbPlanView } from './view'

export interface OrderDayPlan { parts: IbParts; cycle: IbCycleRow; plan: IbPlanView }

/** What the readers that send read through: the plan's reads, which include the recorder's pending splits (`priceSplitPendingRepo`). */
export type IbSendDeps = IbPlanDeps

/**
 * True while the provider's split of the run's ticker is reported and not recorded: the stored prices are still on the old basis, so
 * nothing is sent until the split is recorded. The order day's plan is blocked `split-pending` then (`readForPlan`), so this is the
 * second line of defence: a read of the pending rows made before the plan is read, under the same lock.
 */
const splitPendingFor = async (run: IbRunRow, deps: IbSendDeps): Promise<boolean> => (await deps.repos.priceSplitPendingRepo.list(run.ticker)).length > 0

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
  /** A provisional plan is sent too (the send after a recorded split, from 04:30): the row is a `resend` row with `provisional: true`. */
  sendProvisional?: boolean
  /** Only orders that replace provisional ones: a plan whose newest sent row for its day is not a provisional one answers null. */
  afterProvisional?: boolean
  /** Orders that equal the last sent ones are sent too (the send after a recorded split to a run whose `premarket` hold told the owner to cancel them): the row is logged and sent as any other, and the replace line follows `replacesReached`, so equal orders carry none. */
  evenIfSame?: boolean
  /**
   * Under the lock: null unless the plan day's newest `MESSAGE_KINDS` row is a `morning` or `resend` row with delivery `none` (`dayDelivery`);
   * then the plan is logged as a `resend` row and sent whether or not it is the same, provisional included; a blocked plan answers null.
   * The replace head is decided against the newest sent row of the day that may have reached the owner, not the newest sent row (the controller's
   * call after Task 5's review): it is set when that row's orders differ from the plan, and the provisional reason when that row was provisional
   * and the plan is final. The other options are not read.
   */
  undelivered?: boolean
}

/** True when some sent row of `day` has delivery `telegram`, `web`, `pending` or null: orders the owner may have got, which a replacement names. */
export function reachedOwner(parts: IbParts, day: ISODate): boolean {
  return (parts.sent.find((s) => s.tradeDate === day)?.rows ?? []).some((r) => r.delivery !== 'none')
}

/** Whether a plan replaces orders the owner may hold: it is not the sent ones and one of the day's sent rows may have reached them. */
const replacesReached = (parts: IbParts, plan: IbPlanView): boolean => sentAgainst(parts, plan) === 'differs' && reachedOwner(parts, plan.date)

/**
 * The undelivered retry's reference: the newest sent row of the plan's day that may have reached the owner (delivery not `none`), whose
 * orders the owner holds. `differs`: the plan is not those orders (an unreadable row differs); null when no sent row reached the owner.
 */
function reachedAgainst(parts: IbParts, plan: Pick<IbPlanView, 'date' | 'orders'>): { id: number; differs: boolean } | null {
  const row = (parts.sent.find((s) => s.tradeDate === plan.date)?.rows ?? []).filter((r) => r.delivery !== 'none').at(-1)
  if (row === undefined) return null
  return { id: row.id, differs: row.orders === null || !sameOrders(row.orders.map(orderDto), plan.orders.map(orderDto)) }
}

/** True when the row's state has `provisional: true`; false for null, a state that is not JSON or has no such flag. */
export function isProvisionalRow(row: Pick<IbDayLogRow, 'stateJson'> | null): boolean {
  if (row === null) return false
  try {
    const state: unknown = JSON.parse(row.stateJson)
    return typeof state === 'object' && state !== null && (state as { provisional?: unknown }).provisional === true
  } catch {
    return false
  }
}

/**
 * Writes the log row of a plan that is not blocked and answers the Telegram text, which says that the orders replace the ones sent
 * earlier that day when that is what they do, and why when what they replace was provisional. A provisional plan is a `provisional`
 * row only before 04:30 of its order day: from then on the owner has the orders in hand, so the row is a `resend` row, the sent row
 * the 04:30 pass and every replacement compare with (call A: a pass that finds it leaves the run alone, and a final plan replaces it).
 * The answer carries the message's send turn, taken right after the row is written (`takeSendTurn`): the sender waits for it after the
 * lock and marks it done in a `finally` (`sendIbOrders` does both).
 * `against`: the row `replacesProvisional` reads (the undelivered retry's row that reached the owner); absent, the newest sent row of the day.
 */
async function logPlan(
  { parts, cycle, plan }: OrderDayPlan, replacesSent: boolean, lang: Lang, deps: IbPlanDeps, against?: IbDayLogRow | null,
): Promise<{ logId: number; chunks: string[]; turn: SendTurn }> {
  const head = against !== undefined ? against : await deps.repos.ibDayLogRepo.latestForDate(parts.run.id, plan.date, SENT_KINDS)
  // The state is read only for a plan that replaces what was sent.
  const replacesProvisional = replacesSent && !plan.provisional && isProvisionalRow(against !== undefined ? against : await withTexts(deps.repos.ibDayLogRepo, head))
  const chunks = renderIbOrders(ordersViewOf(parts.run, cycle, plan, replacesSent, replacesProvisional, bookedTakeProfitShares(parts.fills, plan.date)), lang)
  const sentFromNow = !plan.provisional || (deps.now.today === plan.date && deps.now.time >= MORNING_PASS_AT)
  // The moment of the insert, never earlier than the day's newest sent row: rows of one day ascend in moment with their ids.
  const newest = Math.max(0, ...(parts.sent.find((s) => s.tradeDate === plan.date)?.rows ?? []).map((r) => r.sentAt))
  const at = Math.max(deps.clock?.() ?? deps.now.at, newest)
  const logId = await deps.repos.ibDayLogRepo.insert(logRow(sentFromNow ? 'resend' : 'provisional', parts.run.id, cycle.seq, plan, at))
  return guardPending(deps.repos, logId, async () => {
    if (sentFromNow) await liftDayHold(deps.repos, parts.run.id, plan.date)
    return { logId, chunks, turn: takeSendTurn(deps.repos.ibDayLogRepo, parts.run.id) }
  })
}

/**
 * Logs the order day's plan as the run page shows it. `blocked` writes nothing, and is the answer while a split of the run's ticker is
 * pending (reported by the provider and not recorded yet); a `resend` row deletes the day hold of its day (`liftDayHold`). `chunks` is the Telegram text, to be sent after the lock is
 * released, `date` the plan's day, `assumedSplits` the splits that text asks the owner to answer and `assumedDays` the days it asks the owner
 * to settle.
 * `turn`: the send turn of the message (a caller that logs and does not send calls `turn.done()` at once).
 */
export function logIbPlan(
  run: IbRunRow, lang: Lang, deps: IbSendDeps,
): Promise<'blocked' | { logId: number; chunks: string[]; turn: SendTurn; date: string; assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[] }> {
  return withRunLock(run.id, async () => {
    if (await splitPendingFor(run, deps)) return 'blocked' as const
    const read = await orderDayPlan(run, deps)
    if (read.plan.blocked !== null) return 'blocked' as const
    return { ...(await logPlan(read, replacesReached(read.parts, read.plan), lang, deps)), date: read.plan.date, assumedSplits: read.plan.assumedSplits, assumedDays: read.plan.assumedDays }
  })
}

/**
 * The order day's orders, logged as a `resend` row, when they differ from the ones last sent for that day, or none were sent. A
 * provisional plan (no reference price stored for the day) is left alone unless `sendProvisional` says to send it. Null otherwise;
 * nothing is written then, nor while a split of the run's ticker is pending.
 * `chunks` is the Telegram text, to be sent after the lock is released, `plan` what its buttons are built from and `turn` the send turn
 * of the message (a caller that logs and does not send calls `turn.done()` at once).
 * Like every read of the run it first freezes the next cycle when the last one has ended; a caller that has just written has done that.
 * `onlyReplace`: orders are only ever replaced, never sent first: a plan against which nothing was sent for its day answers null too.
 * `afterProvisional`: null unless the newest sent row of the day is a provisional one.
 * `evenIfSame`: orders equal to the last sent ones are sent too.
 */
export function resendIfChanged(
  run: IbRunRow, lang: Lang, deps: IbSendDeps, opts: IbResendOpts = {},
): Promise<{ logId: number; chunks: string[]; turn: SendTurn; plan: IbPlanView } | null> {
  return withRunLock(run.id, async () => {
    if (await splitPendingFor(run, deps)) return null
    const read = await orderDayPlan(run, deps)
    if (opts.undelivered === true) {
      if (read.plan.blocked !== null || !(await dayDelivery(deps.repos.ibDayLogRepo, run.id, read.plan.date)).retry) return null
      const reached = reachedAgainst(read.parts, read.plan)
      const against = reached === null ? null : await deps.repos.ibDayLogRepo.get(run.id, reached.id)
      return { ...(await logPlan(read, reached?.differs === true, lang, deps, against)), plan: read.plan }
    }
    if (read.plan.blocked !== null || (read.plan.provisional && opts.sendProvisional !== true)) return null
    if (opts.afterProvisional === true && !isProvisionalRow(await withTexts(deps.repos.ibDayLogRepo, await deps.repos.ibDayLogRepo.latestForDate(run.id, read.plan.date, SENT_KINDS)))) return null
    const sent = sentAgainst(read.parts, read.plan)
    if ((sent === 'same' && opts.evenIfSame !== true) || (sent === 'none' && opts.onlyReplace === true)) return null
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
