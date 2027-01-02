import { isTradingDay, type ISODate } from '@st/calendar'
import { closedForRun } from '../domain/ib/closed-answer'
import { dayStateOf, storedDaysOf } from '../domain/ib/day-plan'
import { sameAsListed } from '../domain/ib/fix-day'
import { ibNowOf, MORNING_PASS_AT } from '../domain/ib/order-day'
import { blockedNow } from '../domain/ib/plan-blocked'
import type { IbRunRow } from '../domain/ib/repo-types'
import { readForPlan } from '../domain/ib/runs'
import { retryUntilOf, sessionCloseOf } from '../domain/ib/session-close'
import { splitAnswerOn } from '../domain/ib/splits'
import { listsToCancel, ordersOutOf } from '../domain/orders-out'
import { withRunLock } from '../domain/run-lock'
import { near } from '../domain/split-calendar'
import { openSplitFor } from '../domain/split-open'
import type { SplitPauseDeps, SplitPauseRepos } from '../domain/split-pause-types'
import { scaleOrders, type NoOrdersWhy, type TodayAnswer } from '../domain/today-answer'
import { fillsOfToday } from '../domain/today-fills'
import { sendIbDays } from './ib-waiting-send'

const none = (why: NoOrdersWhy): TodayAnswer => ({ kind: 'none', why })

/**
 * The ratio that puts the orders a split voided into its new terms, from the latest closed event near that split: his figures, else the event's.
 * Null, so that no figures are shown, after "No split", for a removed record, and for a list that was planned with the split already in its books.
 */
async function voidedRatio(repos: SplitPauseRepos, runId: number, splitOn: ISODate, today: ISODate): Promise<{ numerator: number; denominator: number } | null> {
  const [events, corrections, lists] = await Promise.all([
    repos.splitEventRepo.listForRun(runId), repos.ibCorrectionRepo.listForRun(runId), listsToCancel(repos, runId, today),
  ])
  const event = events.filter((e) => near(e.effectiveOn, splitOn) && e.closedAt !== null).sort((a, b) => b.closedAt! - a.closedAt!)[0]
  if (event === undefined || event.found === 'removed') return null
  const planned = (stateJson: string): { effectiveOn: ISODate }[] => JSON.parse(stateJson).assumedSplits ?? []
  if (lists.flat().some((p) => planned(p.stateJson).some((s) => near(s.effectiveOn, splitOn)))) return null
  const answer = splitAnswerOn(corrections, event.effectiveOn)
  if (answer?.kind === 'none') return null
  const numerator = answer?.ratioNum ?? event.numerator
  const denominator = answer?.ratioDen ?? event.denominator
  return numerator === null || denominator === null ? null : { numerator, denominator }
}

/** The fill rule of a voided day: no new list while the books miss a fill of today. The rest of the day is his by hand, so he is told all of it. */
async function fillAnswer(deps: SplitPauseDeps, run: IbRunRow, splitOn: ISODate, today: ISODate): Promise<TodayAnswer> {
  const of = { ...run, strategy: 'ib' as const }
  const [fills, voided, ratio] = await Promise.all([
    fillsOfToday(deps.repos, of, today), ordersOutOf(deps.repos, of, today), voidedRatio(deps.repos, run.id, splitOn, today),
  ])
  return { kind: 'fill', fills, voided: scaleOrders(voided, ratio), numerator: ratio?.numerator ?? null, denominator: ratio?.denominator ?? null }
}

const splitIsOpen = async (deps: SplitPauseDeps, run: IbRunRow, today: ISODate): Promise<boolean> =>
  (await openSplitFor(deps.repos, { ...run, strategy: 'ib' }, today)).open !== null

/** Why the day is not to be fixed, or null when it is still open: nothing fixed yet, or voided by a split and to be fixed again. */
async function dayDone(deps: SplitPauseDeps, run: IbRunRow, today: ISODate, time: string): Promise<TodayAnswer | null> {
  const mark = await deps.repos.ibDayCancelRepo.get(run.id, today)
  if (mark?.by.cause === 'pause') return none('own-pause')
  const state = await dayStateOf(deps.repos, run.id, today, time)
  if (mark === null) return state.limit || state.close ? none('already-out') : null
  if (state.again === 'yes') return null
  if (state.again === 'fill') return fillAnswer(deps, run, mark.by.splitOn, today)
  return none((await splitIsOpen(deps, run, today)) ? 'split-open' : 'blocked')
}

/** Whether the list just fixed changes nothing at the broker (`sameAsListed` over `listsToCancel`); false for a day with no voided list. */
async function sameAsVoided(repos: SplitPauseRepos, runId: number, today: ISODate): Promise<boolean> {
  const [old, live] = await Promise.all([listsToCancel(repos, runId, today), repos.ibDayPlanRepo.forDates(runId, [today])])
  const orders = storedDaysOf(live)[0]?.orders
  return orders != null && sameAsListed(old, orders)
}

/** Why an active run whose day is still open was sent nothing. */
async function whyUnsent(deps: SplitPauseDeps, run: IbRunRow, today: ISODate): Promise<NoOrdersWhy> {
  if (await splitIsOpen(deps, run, today)) return 'split-open'
  const { repos } = deps
  // A blocked day stays blocked with a price, so it is said before a missing price.
  const blocked = (await closedForRun(repos, run.id, today)) || (await withRunLock(run.id, async () => {
    const read = await readForPlan(run, { repos, now: ibNowOf(deps).now })
    if (!blockedNow(read)) return false
    // For the list that comes later to name. A price he was already told stays.
    if (read.splitBlock?.kind === 'price-old-terms') await repos.ibDayNoticeRepo.put(run.id, today, 'old-price', read.splitBlock.price)
    return true
  }))
  if (blocked) return 'blocked'
  if ((await repos.ibRefPriceRepo.get(run.ticker, today)) !== null) return 'failed'
  return ibNowOf(deps).now.time < retryUntilOf(today) ? 'no-price' : 'no-more-passes'
}

/**
 * The day's orders of one active IB run, after an answer or a Resume: sent at once when the day takes orders and has a price of today
 * (`sendIbDays`, also when no pass has served the run yet); without a price the next pass sends them. A day that went out is final, but for a
 * day a split voided: it gets one new list while `mayFixAgain` says yes, and `fill` answers with what stops it. Else the answer says why
 * nothing went out (`whyUnsent`).
 */
export async function sendIbToday(deps: SplitPauseDeps, runId: number): Promise<TodayAnswer> {
  const { repos } = deps
  const run = await repos.ibRunRepo.get(runId)
  if (run?.status !== 'active') return none('inactive')
  const { now } = ibNowOf(deps)
  if (!isTradingDay(now.today)) return none('not-trading')
  // A day is fixed once, from the first pass on.
  if (now.time < MORNING_PASS_AT) return none('before-morning')
  if (now.time >= sessionCloseOf(now.today)) return none('after-close')
  const done = await dayDone(deps, run, now.today, now.time)
  if (done !== null) return done
  if ((await repos.priceSplitPendingRepo.list(run.ticker)).length > 0) return none('prices-pending')
  if ((await sendIbDays(deps, run.ticker, [run], 'a resumed run')).has(runId)) return { kind: 'sent', same: await sameAsVoided(repos, runId, now.today) }
  // The price look may have paused the run, and another sender may have fixed the day meanwhile.
  if ((await repos.ibRunRepo.get(runId))?.status !== 'active') return none((await splitIsOpen(deps, run, now.today)) ? 'split-open' : 'inactive')
  // The price request takes time, and the close may have passed meanwhile.
  if (ibNowOf(deps).now.time >= sessionCloseOf(now.today)) return none('after-close')
  const meanwhile = await dayDone(deps, run, now.today, now.time)
  if (meanwhile !== null) return meanwhile
  return none(await whyUnsent(deps, run, now.today))
}
