import { nextTradingDay, type ISODate } from '@st/calendar'
import { renderIbSkipped, renderIbUnsentFinal, renderIbWaiting, type IbSkipReason } from '@st/telegram/ib'
import { assumption } from '../domain/ib/assumed'
import { assumedForPlan } from '../domain/ib/assumed-views'
import { ensureCycle } from '../domain/ib/cycles'
import { assumedLinesOf, blockedOf, logRow } from '../domain/ib/day-log'
import { dayDelivery, provisionalOnly } from '../domain/ib/delivery'
import { expectedSplitFor } from '../domain/ib/expected-split'
import { isDayHoldOf } from '../domain/ib/load'
import type { IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { retryUntilOf, sessionCloseOf } from '../domain/ib/session-close'
import { splitBlockFor } from '../domain/ib/split-block'
import { splitBlockLine } from '../domain/ib/split-hold'
import { assumedSplitViews, splitMismatchViews } from '../domain/ib/split-views'
import { planView, type IbPlanView } from '../domain/ib/view'
import type { DayRepoSurface } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn } from '../domain/send-turns'
import type { NoticeText } from '../wire/broadcast'
import { ibOrdersNotice } from '../wire/ib-orders'
import type { DayDeps } from './day'
import { notifyDay } from './notify'

export type IbOutcome = 'sent' | 'paused' | 'skipped' | 'failed' | 'nothing'

/** The skip reasons that hold the day: the data is missing or cannot be used, or the run waits for a split to be answered. */
export const DAY_HOLD_REASONS: ReadonlySet<IbSkipReason> = new Set<IbSkipReason>(['no-data', 'split-pending', 'split-expected', 'split-merge', 'split-books'])

/**
 * Whether no pass has anything left to do for a run today. An active run is served by a sent row of today, unless the day's newest orders
 * message is a `morning` or `resend` row sent to no chat (`dayDelivery(...).retry`: the passes send it again), or by a latest skipped row of
 * today written for `no-funds` (its cycle cannot open until the owner closes the run); a paused run by its `paused` row of today. A run
 * skipped `unsettled` is not served: a settle that day can unblock it.
 */
export async function servedToday(repos: DayRepoSurface, run: IbRunRow, today: ISODate): Promise<boolean> {
  const { ibDayLogRepo } = repos
  if (run.status === 'paused') return (await ibDayLogRepo.latestForDate(run.id, today, ['paused'])) !== null
  if (await ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) return !(await dayDelivery(ibDayLogRepo, run.id, today)).retry
  const skipped = await ibDayLogRepo.latestForDate(run.id, today, ['skipped'])
  return skipped !== null && blockedOf(skipped.stateJson) === 'no-funds'
}

/**
 * A day with no orders, written at the first block: one skipped row, a day hold for the reasons that hold the day, and one message with the
 * retry line (and the held line). The plan is read again under the run lock with no stored reference (so it holds no jump block, and with a
 * split pending the stored close is on the old basis, so it is read without its last close), and its block names the skip, the caller's
 * reason (`asked`) only when it is `split-pending` and the plan is not blocked `unsettled` or `no-funds` (those keep their own reason and get no
 * day hold): a run that asked as `no-data` while a pair or a broken book blocks it gets
 * `split-merge` or `split-books`. A plan that is no longer blocked answers `replan` (planned once more in the same pass; `retried`: it was
 * already, so the run counts `failed` and the next pass serves it). A plan blocked `paused` or `split-jump` writes nothing: the next pass serves
 * it through its own steps. With a skipped row of today already there nothing is written and the run counts `failed` (`no-funds`: nothing).
 * A run that is not active any more, or whose orders went out meanwhile, answers `nothing`.
 * The message takes a send turn right after the skipped row (`takeSendTurn`) and waits for it after the lock, so that the orders a trigger
 * sends right after the skip arrive behind it; the text ends with the provisional line when the day's newest orders message is a provisional row (`provisionalOnly`, read in the lock); the turn is done in a `finally`, whatever the text build or the send does.
 */
export async function skippedDay(deps: DayDeps, id: number, today: ISODate, asked: IbSkipReason, retried = false): Promise<IbOutcome | 'replan'> {
  const { repos } = deps
  const step = await withRunLock(id, async () => {
    const fresh = await repos.ibRunRepo.get(id)
    if (!fresh || fresh.status !== 'active') return null
    if (await repos.ibDayLogRepo.latestForDate(id, today, SENT_KINDS)) return null
    const { parts, cycle, morning: replayed, waiting, waitingClose } = await ensureCycle(fresh, repos, today)
    const morning = asked === 'split-pending' ? { ...replayed, lastClose: null } : replayed
    const assumed = assumedForPlan(assumption(parts, cycle), today)
    const expectedSplit = await expectedSplitFor(parts, repos, today)
    const plan = planView({
      run: fresh, cycle, morning, storedRef: null, date: today, waiting, waitingClose, assumedSplits: assumedSplitViews(parts, cycle), ...assumed, expectedSplit,
      splitBlock: splitBlockFor(parts, null, morning, today, today), splitMismatches: splitMismatchViews(parts, cycle),
    })
    if (plan.blocked === null) return retried ? ('failed' as const) : ('replan' as const)
    if (plan.blocked === 'paused' || plan.blocked === 'split-jump') return 'failed' as const
    const keepsOwn = plan.blocked === 'unsettled' || plan.blocked === 'no-funds'
    const reason: IbSkipReason = asked === 'split-pending' && !keepsOwn ? 'split-pending' : plan.blocked === 'no-close' ? 'no-data' : plan.blocked
    if (await repos.ibDayLogRepo.latestForDate(id, today, ['skipped'])) return reason === 'no-funds' ? null : ('failed' as const)
    if (DAY_HOLD_REASONS.has(reason)) await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: nextTradingDay(today), reason: 'no-data' })
    await repos.ibDayLogRepo.insert(logRow('skipped', id, cycle.seq, plan))
    return { run: fresh, plan, reason, provisional: await provisionalOnly(repos.ibDayLogRepo, id, today), turn: takeSendTurn(repos, id) }
  })
  if (step === null) return 'nothing'
  if (typeof step === 'string') return step
  try {
    const view = { runId: id, name: step.run.name, ticker: step.run.ticker, date: today, until: retryUntilOf(today) }
    const text = step.reason === 'unsettled'
      ? waitingNotice({ ...view, provisional: step.provisional }, step.plan, deps)
      : renderIbSkipped({ ...view, reason: step.reason, expected: step.plan.expectedSplit ?? undefined, split: splitBlockLine(step.plan.splitBlock) ?? undefined, provisional: step.provisional }, deps.digestLang)
    await step.turn.wait()
    await notifyDay(deps, id, text, step.reason === 'unsettled' ? 'ib-waiting' : 'ib-skipped')
    return 'skipped'
  } finally {
    step.turn.done()
  }
}

/**
 * The final pass's message: for each active run of `runs` with a day hold dated today and no sent row today, one `ib-unsent-final` message
 * (kind `ib-skipped`) naming the cutoff and the close. A run whose orders went out, by a pass or by a resend, has no hold left and gets none.
 * A failure is logged and never thrown: the next run is still looked at.
 */
export async function unsentAtFinal(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<void> {
  const { repos } = deps
  for (const run of runs) {
    if (run.status !== 'active') continue
    try {
      const held = (await repos.ibHoldRepo.listForRun(run.id)).some((h) => isDayHoldOf(h, today))
      if (!held || (await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS))) continue
      const text = renderIbUnsentFinal({ name: run.name, ticker: run.ticker, date: today, until: retryUntilOf(today), close: sessionCloseOf(today) }, deps.digestLang)
      await notifyDay(deps, run.id, text, 'ib-skipped')
    } catch (e) {
      console.error('ib final message failed:', { runId: run.id, ticker: run.ticker }, String(e))
    }
  }
}

/**
 * The skip line of a waiting run (the head of a plan that waits for a close only names that day, `closeDay`), the assumed splits and days of its
 * plan as the orders message words them, and their buttons.
 */
export function waitingNotice(
  view: { runId: number; name: string; ticker: string; date: ISODate; until?: string; provisional?: boolean }, plan: IbPlanView, deps: DayDeps,
): NoticeText {
  const closeDay = plan.waitingClose === null ? {} : { closeDay: plan.waitingClose }
  return ibOrdersNotice(view.runId, renderIbWaiting({ ...view, ...closeDay, ...assumedLinesOf(plan) }, deps.digestLang), plan, deps.digestLang)
}
