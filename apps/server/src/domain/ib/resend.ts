import { renderIbOrders } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { withRunLock } from '../run-lock'
import { assumption } from './assumed'
import { assumedForPlan, type IbAssumedDayView } from './assumed-views'
import { logRow, ordersViewOf } from './day-log'
import type { IbParts } from './load'
import { MORNING_PASS_AT } from './order-day'
import type { IbCycleRow, IbDayLogRow, IbRunRow } from './repo-types'
import { readForPlan, type IbReadDeps } from './runs'
import { SENT_KINDS } from './sent-orders'
import { assumedSplitViews, splitMismatchViews, type IbAssumedSplitView } from './split-views'
import { planView, sentAgainst, type IbPlanView } from './view'

export interface OrderDayPlan { parts: IbParts; cycle: IbCycleRow; plan: IbPlanView }

/** Inside the run lock: the order day's plan as the run page shows it, with what it was read from. */
export async function orderDayPlan(run: IbRunRow, deps: IbReadDeps): Promise<OrderDayPlan> {
  const { parts, cycle, morning, waiting, target, expectedSplit } = await readForPlan(run, deps)
  const storedRef = await deps.repos.ibRefPriceRepo.get(parts.run.ticker, target)
  const plan = planView({
    run: parts.run, cycle, morning, storedRef, date: target, waiting, assumedSplits: assumedSplitViews(parts, cycle),
    ...assumedForPlan(assumption(parts, cycle), target), expectedSplit, splitBlock: null, splitMismatches: splitMismatchViews(parts, cycle),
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
 */
async function logPlan(
  { parts, cycle, plan }: OrderDayPlan, replacesSent: boolean, lang: Lang, deps: IbReadDeps,
): Promise<{ logId: number; chunks: string[] }> {
  const sentRow = await deps.repos.ibDayLogRepo.latestForDate(parts.run.id, plan.date, SENT_KINDS)
  const replacesProvisional = replacesSent && !plan.provisional && isProvisionalRow(sentRow)
  const chunks = renderIbOrders(ordersViewOf(parts.run, cycle, plan, replacesSent, replacesProvisional), lang)
  const sentFromNow = !plan.provisional || (deps.now.today === plan.date && deps.now.time >= MORNING_PASS_AT)
  const logId = await deps.repos.ibDayLogRepo.insert(logRow(sentFromNow ? 'resend' : 'provisional', parts.run.id, cycle.seq, plan, deps.now.at))
  return { logId, chunks }
}

/**
 * Logs the order day's plan as the run page shows it. `blocked` writes nothing; `chunks` is the Telegram text, to be sent after the lock is
 * released, `assumedSplits` the splits that text asks the owner to answer and `assumedDays` the days it asks the owner to settle.
 */
export function logIbPlan(
  run: IbRunRow, lang: Lang, deps: IbReadDeps,
): Promise<'blocked' | { logId: number; chunks: string[]; assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[] }> {
  return withRunLock(run.id, async () => {
    const read = await orderDayPlan(run, deps)
    if (read.plan.blocked !== null) return 'blocked' as const
    return { ...(await logPlan(read, sentAgainst(read.parts, read.plan) === 'differs', lang, deps)), assumedSplits: read.plan.assumedSplits, assumedDays: read.plan.assumedDays }
  })
}

/**
 * The order day's orders, logged as a `resend` row, when they differ from the ones last sent for that day, or none were sent. A
 * provisional plan (no reference price stored for the day) is left alone unless `sendProvisional` says to send it. Null otherwise;
 * nothing is written then.
 * `chunks` is the Telegram text, to be sent after the lock is released, and `plan` what its buttons are built from.
 * Like every read of the run it first freezes the next cycle when the last one has ended; a caller that has just written has done that.
 * `onlyReplace`: orders are only ever replaced, never sent first: a plan against which nothing was sent for its day answers null too.
 * `afterProvisional`: null unless the newest sent row of the day is a provisional one.
 */
export function resendIfChanged(
  run: IbRunRow, lang: Lang, deps: IbReadDeps, opts: IbResendOpts = {},
): Promise<{ logId: number; chunks: string[]; plan: IbPlanView } | null> {
  return withRunLock(run.id, async () => {
    const read = await orderDayPlan(run, deps)
    if (read.plan.blocked !== null || (read.plan.provisional && opts.sendProvisional !== true)) return null
    if (opts.afterProvisional === true && !isProvisionalRow(await deps.repos.ibDayLogRepo.latestForDate(run.id, read.plan.date, SENT_KINDS))) return null
    const sent = sentAgainst(read.parts, read.plan)
    if (sent === 'same' || (sent === 'none' && opts.onlyReplace === true)) return null
    return { ...(await logPlan(read, sent === 'differs', lang, deps)), plan: read.plan }
  })
}

/**
 * The order day's plan when it waits to be settled (`unsettled`: the cycle looks ended on an assumption) while orders were sent for that day,
 * those orders being out at the broker; null for any other plan. Read inside the run lock, as `resendIfChanged` reads it.
 */
export function unsettledWithSent(run: IbRunRow, deps: IbReadDeps): Promise<IbPlanView | null> {
  return withRunLock(run.id, async () => {
    const read = await orderDayPlan(run, deps)
    return read.plan.blocked === 'unsettled' && sentAgainst(read.parts, read.plan) !== 'none' ? read.plan : null
  })
}
