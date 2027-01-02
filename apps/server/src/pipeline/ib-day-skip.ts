import { nextTradingDay, type ISODate } from '@st/calendar'
import { renderIbSkipped, renderIbUnsentFinal, renderIbWaiting, type IbSkipReason } from '@st/telegram/ib'
import { langOf, t } from '@st/telegram/i18n'
import { cancelToldOf } from '../domain/ib/cancel-day'
import { assumedLinesOf, blockedOf, logRow } from '../domain/ib/day-log'
import { closeFixedOf, dayStateOf } from '../domain/ib/day-plan'
import { withTexts } from '../domain/ib/day-log-read'
import { dayDelivery } from '../domain/ib/delivery'
import { isDayHoldOf } from '../domain/ib/load'
import { readDay } from '../domain/ib/plan-input'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { retryUntilOf, sessionCloseOf } from '../domain/ib/session-close'
import { splitBlockFor } from '../domain/ib/split-block'
import { splitBlockLine } from '../domain/ib/split-hold'
import { planFor, type IbPlanView } from '../domain/ib/view'
import type { DayRepoSurface } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn } from '../domain/send-turns'
import { etTime, todayEt } from '../domain/ny-time'
import type { NoticeText } from '../wire/broadcast'
import { ibOrdersNotice } from '../wire/ib-orders'
import type { DayDeps } from './day'
import { notifyDay } from './notify'

export type IbOutcome = 'sent' | 'paused' | 'skipped' | 'waiting' | 'failed' | 'nothing'

/** The skip reasons that hold the day: the data is missing or cannot be used, or the run waits for a split to be answered. */
export const DAY_HOLD_REASONS: ReadonlySet<IbSkipReason> = new Set<IbSkipReason>(['no-data', 'split-pending', 'split-expected', 'split-merge', 'split-books', 'no-price'])

/**
 * Whether no pass has anything left to do for a run at `now` (epoch seconds) today. A day with a cancel mark is not served while it may be fixed
 * again, and else is served once its cancel message is told (`cancelToldOf`), whatever else holds. Else an active run is served by the day's close part, unless the day's newest orders
 * message is a `morning` or `resend` row sent to no chat (`dayDelivery(...).retry`: the passes send it again), or by a latest skipped row of
 * today written for `no-funds` (its cycle cannot open until the owner closes the run); a paused run by its `paused` row of today or by the
 * close part (a run paused after its orders went out: no pass writes a `paused` row for it). A run skipped `unsettled` is not served: a settle
 * that day can unblock it.
 */
export async function servedToday(repos: DayRepoSurface, run: IbRunRow, today: ISODate, now: number): Promise<boolean> {
  const { ibDayLogRepo } = repos
  const state = await dayStateOf(repos, run.id, today, etTime(new Date(now * 1000)))
  if (state.cancelled) return state.again !== 'yes' && cancelToldOf(repos, run.id, today, now)
  if (run.status === 'paused') return state.close || (await ibDayLogRepo.latestForDate(run.id, today, ['paused'])) !== null
  if (state.close) return !(await dayDelivery(repos, run.id, today)).retry
  const skipped = await withTexts(ibDayLogRepo, await ibDayLogRepo.latestForDate(run.id, today, ['skipped']))
  return skipped !== null && blockedOf(skipped.stateJson) === 'no-funds'
}

/**
 * Whether an earlier day of the run already told the owner that cycle `cycleSeq` ended with no funds for the next: a `skipped` row of that cycle dated
 * before `today` whose plan was blocked `no-funds`. The row is the record, so nothing is stored for it.
 */
async function noFundsTold(repo: DayRepoSurface['ibDayLogRepo'], runId: number, cycleSeq: number, today: ISODate): Promise<boolean> {
  const rows = (await repo.listLight(runId)).filter((r) => r.kind === 'skipped' && r.cycleSeq === cycleSeq && r.tradeDate < today).sort((a, b) => b.id - a.id)
  for (const r of rows) {
    const row = await repo.get(runId, r.id)
    if (row !== null && blockedOf(row.stateJson) === 'no-funds') return true
  }
  return false
}

/**
 * A day with no orders, written at the first block: one skipped row, a day hold for the reasons that hold the day, and one message with the
 * retry line (and the held line). The plan is read again under the run lock with the day's stored price, when there is one, and no jump block of that price (with a
 * split pending the stored close is on the old basis, so it is read without its last close), and its block names the skip, the caller's
 * reason (`asked`) only when it is `split-pending` and the plan is not blocked `unsettled` or `no-funds` (those keep their own reason and get no
 * day hold): a run that asked as `no-data` while a pair or a broken book blocks it gets
 * `split-merge` or `split-books`. A plan that is no longer blocked answers `replan` (planned once more in the same pass; `retried`: it was
 * already, so the run counts `failed` and the next pass serves it). A plan blocked `paused`, `split-jump` or `price-old-terms` writes nothing:
 * the next pass serves it through its own steps. With a skipped row of today already there nothing is written and the run counts `waiting` (`no-funds`: nothing),
 * unless the reason now holds the day and the run has no day hold of today (skipped `unsettled`, settled, then without a price): the hold
 * records that this was told, so it goes on as at the first block.
 * A run that is not active any more, or whose day's close orders are fixed meanwhile (`closeFixedOf`), answers `nothing`.
 * `no-funds` is told once per cycle end: a later day writes its skipped row (the run is served) and sends nothing when an earlier skipped row of the same
 * cycle was blocked `no-funds` (`noFundsTold`); the run page's banner stays.
 * From the day's cutoff on (a press), the message has no retry line; a reason that holds the day still says so.
 * The message takes a send turn right after the skipped row (`takeSendTurn`) and waits for it after the lock, so that the orders a trigger
 * sends right after the skip arrive behind it; the turn is done in a `finally`, whatever the text build or the send does.
 */
export async function skippedDay(deps: DayDeps, id: number, today: ISODate, asked: IbSkipReason, retried = false): Promise<IbOutcome | 'replan'> {
  const { repos } = deps
  const step = await withRunLock(id, async () => {
    const fresh = await repos.ibRunRepo.get(id)
    if (!fresh || fresh.status !== 'active') return null
    const state = await dayStateOf(repos, id, today, nyNowOf(deps).time)
    if (closeFixedOf(state)) return null
    const { parts, cycle, morning: replayed, waiting, waitingClose, days, expectedSplit } = await readDay(repos, fresh, today)
    const morning = asked === 'split-pending' ? { ...replayed, lastClose: null } : replayed
    const storedRef = await repos.ibRefPriceRepo.get(fresh.ticker, today)
    const plan = planFor(parts, cycle, morning, {
      storedRef, date: today, waiting, waitingClose, expectedSplit, splitBlock: splitBlockFor(parts, null, today, today), assumed: { days, on: today },
    })
    if (plan.blocked === null) return retried ? ('failed' as const) : ('replan' as const)
    // Never here, as the plan is not told of a mark; it narrows `blocked` to the skip reasons.
    if (plan.blocked === 'cancelled') return null
    if (plan.blocked === 'paused' || plan.blocked === 'split-jump' || plan.blocked === 'price-old-terms') return 'failed' as const
    const keepsOwn = plan.blocked === 'unsettled' || plan.blocked === 'no-funds'
    const reason: IbSkipReason = asked === 'split-pending' && !keepsOwn ? 'split-pending' : plan.blocked === 'no-close' ? 'no-data' : plan.blocked
    if (await repos.ibDayLogRepo.latestForDate(id, today, ['skipped'])) {
      if (reason === 'no-funds') return null
      if (!DAY_HOLD_REASONS.has(reason) || (await repos.ibHoldRepo.listForRun(id)).some((h) => isDayHoldOf(h, today))) return 'waiting' as const
    }
    if (DAY_HOLD_REASONS.has(reason)) await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: nextTradingDay(today), reason: 'no-data' })
    const told = reason === 'no-funds' && (await noFundsTold(repos.ibDayLogRepo, id, cycle.seq, today))
    await repos.ibDayLogRepo.insert(logRow('skipped', id, cycle.seq, plan))
    if (told) return 'skipped' as const
    return { run: fresh, plan, reason, again: state.cancelled, turn: takeSendTurn(repos.ibDayLogRepo, id) }
  })
  if (step === null) return 'nothing'
  if (typeof step === 'string') return step
  try {
    const view = { runId: id, name: step.run.name, ticker: step.run.ticker, date: today, until: retryUntilAhead(deps, today), again: step.again }
    const text = step.reason === 'unsettled'
      ? waitingNotice(view, step.plan, deps)
      : renderIbSkipped({ ...view, reason: step.reason, expected: step.plan.expectedSplit ?? undefined, split: splitBlockLine(step.plan.splitBlock) ?? undefined }, langOf(deps.digestLang))
    await step.turn.wait()
    await notifyDay(deps, id, text, step.reason === 'unsettled' ? 'ib-waiting' : 'ib-skipped')
    return 'skipped'
  } finally {
    step.turn.done()
  }
}

/** The day's cutoff while it is still ahead: from it on no pass tries again, and a skip message does not say so. */
function retryUntilAhead(deps: DayDeps, today: ISODate): string | undefined {
  const until = retryUntilOf(today)
  const { time, at } = nyNowOf(deps)
  // With no clock injected the day and the time are read apart: a cutoff has passed only on the clock's own day.
  return todayEt(new Date(at * 1000)) === today && time >= until ? undefined : until
}

/**
 * The final pass's message: for each active run of `runs` with a day hold dated today whose close orders are not fixed (`closeFixedOf`), one
 * message of kind `ib-skipped`: `ib-unsent-final`, naming the cutoff and the close, or, for a voided day that may still be fixed again, that
 * the new list was not sent. A run whose close orders were fixed has no hold left and gets none.
 * A failure is logged and never thrown: the next run is still looked at.
 */
export async function unsentAtFinal(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<void> {
  const { repos } = deps
  for (const run of runs) {
    try {
      // The listed row is the pass's start: a run this pass paused meanwhile is not active any more.
      if ((await repos.ibRunRepo.get(run.id))?.status !== 'active') continue
      const held = (await repos.ibHoldRepo.listForRun(run.id)).some((h) => isDayHoldOf(h, today))
      if (!held) continue
      const state = await dayStateOf(repos, run.id, today, nyNowOf(deps).time)
      if (closeFixedOf(state)) continue
      const lang = langOf(deps.digestLang)
      // The day's first list went out, so "today's orders were not sent" would be wrong for it.
      const text = state.cancelled ? t('ib-again-unsent', lang, { name: run.name, ticker: run.ticker })
        : renderIbUnsentFinal({ name: run.name, ticker: run.ticker, date: today, until: retryUntilOf(today), close: sessionCloseOf(today) }, lang)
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
  view: { runId: number; name: string; ticker: string; date: ISODate; until?: string; again?: boolean }, plan: IbPlanView, deps: DayDeps,
): NoticeText {
  const lang = langOf(deps.digestLang)
  const closeDay = plan.waitingClose === null ? {} : { closeDay: plan.waitingClose }
  return ibOrdersNotice(view.runId, renderIbWaiting({ ...view, ...closeDay, ...assumedLinesOf(plan) }, lang), plan, lang)
}
