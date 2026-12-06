import { isTradingDay, nextTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import { renderIbOrders, renderIbSkipped, renderIbSplitHold, renderIbWaiting, type IbSkipReason } from '@st/telegram/ib'
import { t } from '@st/telegram/i18n'
import { assumption } from '../domain/ib/assumed'
import { assumedForPlan } from '../domain/ib/assumed-views'
import { ensureCycle } from '../domain/ib/cycles'
import { assumedLinesOf, epochSeconds, logRow, ordersViewOf } from '../domain/ib/day-log'
import { expectedSplitFor, expectedSplitNow } from '../domain/ib/expected-split'
import type { IbHoldEvidence, IbRunRow } from '../domain/ib/repo-types'
import { liftDayHold } from '../domain/ib/resend'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { closeOn, splitSuspected } from '../domain/ib/split-check'
import { splitBlockFor, type IbSplitBlock } from '../domain/ib/split-block'
import { logPaused, pauseForJump, pauseForSplit, splitBlockLine } from '../domain/ib/split-hold'
import { assumedSplitViews, splitMismatchViews } from '../domain/ib/split-views'
import { planView, type IbPlanView } from '../domain/ib/view'
import type { DayRepoSurface } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import type { NoticeText } from '../wire/broadcast'
import { ibOrdersNotice, sendIbOrders } from '../wire/ib-orders'
import { noticeSplitFractions } from '../wire/ib-split-fraction'
import { finalizePass } from '../wire/ib-premarket'
import { fetchClose, fetchCloseOutcome } from './close'
import type { DayDeps } from './day'
import { ibMorningBusy, ibMorningIdle, registerPass } from './ib-morning-state'
import { notifyDay } from './notify'

export { ibMorningBusy, ibMorningIdle }

type Counts = { sent: number; paused: number; skipped: number; failed: number }
export type IbMorningResult = 'closed' | Counts
type Outcome = keyof Counts | 'nothing'

/**
 * The 04:30 job (and its 05:00, 06:00 and 07:00 retries): the day's orders of every active IB run, sent once, with a daily log row.
 * A run whose orders already went out today, by an earlier pass or by a resend, is left alone.
 * Every pass first asks the provider about each active run's ticker, so a split reported this morning is recorded before any run is planned.
 * While a reported split could not be recorded, no run on that ticker is planned: its stored prices are still on the old basis.
 * A run on a ticker whose split the calendar lists and nothing has answered is not planned either (`split-expected`), whatever its closes.
 * The same holds for a plan blocked by a pair of splits that may be one (`split-merge`) or by an assumed split that breaks the books
 * (`split-books`); a plan blocked by a pre-market jump (`split-jump`) pauses the run with a hold and a message.
 * `last` is the 07:00 pass: a run still without its last close, with a split still pending or expected, or still waiting to be settled, then gets a skipped day.
 */
export function runIbMorning(deps: DayDeps, opts: { last: boolean }): Promise<IbMorningResult> {
  return registerPass(ibMorningPass(deps, opts))
}

async function ibMorningPass(deps: DayDeps, opts: { last: boolean }): Promise<IbMorningResult> {
  const today = deps.today()
  if (!isTradingDay(today)) return 'closed'
  const counts: Counts = { sent: 0, paused: 0, skipped: 0, failed: 0 }
  let runs: IbRunRow[]
  try {
    runs = (await deps.repos.ibRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')
  } catch (e) {
    console.error('ib morning run list failed:', String(e))
    await notifyDay(deps, null, t('ib-warn-list-error', deps.digestLang), 'ib-list-error')
    return { ...counts, failed: 1 }
  }
  const pending = await askForSplits(deps, runs, today)
  await noticeSplitFractions(deps, runs, today, pending)
  await finalizePass(deps, runs, pending)
  for (const run of runs) {
    const outcome = await processRun(deps, run, today, { final: opts.last, splitPending: pending.has(run.ticker) })
    if (outcome !== 'nothing') counts[outcome]++
  }
  return counts
}

/**
 * One last-close request per distinct ticker of the active runs: the splits the answer reports are handed to the recorder.
 * Answers the tickers with a reported split that could not be recorded. A provider that cannot be reached is not one of them:
 * the job goes on with what is stored, and a run still without its last close asks again in its own turn. Never throws.
 */
async function askForSplits(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<Set<string>> {
  const pending = new Set<string>()
  for (const ticker of new Set(runs.filter((r) => r.status === 'active').map((r) => r.ticker))) {
    if (await askTickerSplits(deps, ticker, today)) pending.add(ticker)
  }
  return pending
}

/** The pass's split step for one ticker: the last close and its splits asked, a reported split recorded; true while one is pending. Never throws. */
export async function askTickerSplits(deps: DayDeps, ticker: string, today: ISODate): Promise<boolean> {
  return (await fetchCloseOutcome(deps, ticker, today)).splitsPending
}

type SplitWait = 'split-expected' | 'split-merge' | 'split-books'

/** `splitPending`: the pass-start request reported a split of the run's ticker that could not be recorded. */
interface Pass { final: boolean; splitPending: boolean; retried?: boolean }

async function processRun(deps: DayDeps, run: IbRunRow, today: ISODate, pass: Pass): Promise<Outcome> {
  try {
    return await planRun(deps, run, today, pass)
  } catch (e) {
    console.error('ib morning run failed:', { runId: run.id, ticker: run.ticker }, String(e))
    await notifyDay(deps, run.id, t('ib-warn-run-error', deps.digestLang, { id: run.id, ticker: run.ticker }), 'run-error')
    return 'failed'
  }
}

async function planRun(deps: DayDeps, listed: IbRunRow, today: ISODate, pass: Pass): Promise<Outcome> {
  const { final, splitPending } = pass
  const { repos } = deps
  // A run that waited for a split that was answered in the meantime is planned once more in this pass (never a second time).
  const afterWaiting = async (outcome: Outcome | 'replan'): Promise<Outcome> => {
    if (outcome !== 'replan') return outcome
    if (!pass.retried) return planRun(deps, listed, today, { ...pass, retried: true })
    console.log('ib morning: the run was blocked again after it was planned once more in this pass, left to the next morning (no pass comes after the last):', { runId: listed.id, ticker: listed.ticker })
    return 'nothing'
  }
  if (await repos.ibDayLogRepo.latestForDate(listed.id, today, SENT_KINDS)) return 'nothing'
  if (listed.status === 'paused') return pausedDay(repos, listed.id, today)
  // The stored prices are on the old basis until the split is recorded: nothing is read or stored for the run in this pass.
  if (splitPending) {
    if (final) return skippedDay(deps, listed.id, today, 'split-pending')
    console.log('ib morning: a reported split is pending, will retry:', { runId: listed.id, ticker: listed.ticker })
    return 'failed'
  }
  // A split the calendar lists and nothing has answered: the books are in pre-split shares, so no run on it is planned, whatever its closes.
  if (await expectedSplitNow(listed, repos, today)) return afterWaiting(await waitingDay(deps, listed, today, final, 'split-expected'))

  const prev = prevTradingDay(today)
  const prev2 = prevTradingDay(prev)
  let closes = await repos.priceHistoryRepo.listForTicker(listed.ticker)
  if (closeOn(closes, prev) === null) {
    await fetchClose(deps, listed.ticker, today)
    closes = await repos.priceHistoryRepo.listForTicker(listed.ticker)
  }
  const lastClose = closeOn(closes, prev)

  const corrections = await repos.ibCorrectionRepo.listForRun(listed.id)
  const recorded = await repos.priceSplitRepo.listForTicker(listed.ticker)
  if (splitSuspected({ closes, corrections, recorded, prev, prev2, last: final })) {
    const prevClose = closeOn(closes, prev2)
    const evidence: IbHoldEvidence = lastClose !== null && prevClose !== null
      ? { splitTrigger: 'closes', priceBefore: prevClose, priceAfter: lastClose }
      : { splitTrigger: 'missing', priceBefore: null, priceAfter: null }
    const run = await pauseForSplit(repos, listed.id, today, evidence)
    if (!run) return 'nothing'
    const view = { runId: run.id, name: run.name, ticker: run.ticker, prevDate: prev2, prevClose, lastDate: prev, lastClose }
    await notifyDay(deps, run.id, renderIbSplitHold(view, deps.digestLang), 'ib-split')
    return 'paused'
  }
  if (lastClose === null) {
    if (!final) {
      console.log('ib morning: last close missing, will retry:', { runId: listed.id, ticker: listed.ticker })
      return 'failed'
    }
    return skippedDay(deps, listed.id, today, 'no-data')
  }

  // Inside a pass only the step before the loop stores the day's price (the request, else the stored 04:00 candle); the loop only reads it,
  // and with none stored the plan is provisional. A price that appears meanwhile is stored by the next pass's step or candle run, which
  // replaces every provisional run on the ticker once.
  const ref = await repos.ibRefPriceRepo.get(listed.ticker, today)
  const step = await withRunLock(listed.id, async () => {
    const run = await repos.ibRunRepo.get(listed.id)
    if (!run || run.status !== 'active') return null
    if (await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) return null
    const { parts, cycle, morning, waiting } = await ensureCycle(run, repos, today)
    const assumed = assumedForPlan(assumption(parts, cycle), today)
    const expectedSplit = await expectedSplitFor(parts, repos, today)
    const splitBlock = splitBlockFor(parts, ref, morning, today, today)
    const plan = planView({
      run, cycle, morning, storedRef: ref, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle), ...assumed, expectedSplit, splitBlock,
      splitMismatches: splitMismatchViews(parts, cycle),
    })
    if (plan.blocked === 'paused') {
      if (!(await repos.ibDayLogRepo.latestForDate(run.id, today, ['paused']))) await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
      return { outcome: 'paused' as const }
    }
    if (plan.blocked === 'split-jump') {
      if (splitBlock?.kind !== 'jump') throw new Error(`ib run ${run.id}: the plan is blocked split-jump with no jump block`)
      return { outcome: 'jump' as const, block: splitBlock }
    }
    if (plan.blocked !== null) return { outcome: 'skipped' as const, reason: plan.blocked === 'no-close' ? ('no-data' as const) : plan.blocked }
    const chunks = renderIbOrders(ordersViewOf(run, cycle, plan), deps.digestLang)
    await repos.ibDayLogRepo.insert(logRow('morning', run.id, cycle.seq, plan, epochSeconds(deps.now)))
    await liftDayHold(repos, run.id, today)
    return { outcome: 'sent' as const, run, chunks, plan }
  })
  if (!step) return 'nothing'
  if (step.outcome === 'sent') {
    await sendIbOrders(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }, step.run.id, step.chunks, step.plan, deps.digestLang,
    )
    return 'sent'
  }
  if (step.outcome === 'paused') return 'paused'
  if (step.outcome === 'jump') return holdForJump(deps, listed.id, today, step.block)
  if (step.reason === 'split-expected' || step.reason === 'split-merge' || step.reason === 'split-books') {
    return afterWaiting(await waitingDay(deps, listed, today, final, step.reason))
  }
  // The owner may still settle what is assumed this morning, so only the last pass gives the day up.
  if (step.reason === 'unsettled' && !final) {
    console.log('ib morning: waiting to be settled, will retry:', { runId: listed.id, ticker: listed.ticker })
    return 'failed'
  }
  return skippedDay(deps, listed.id, today, step.reason)
}

/**
 * A run whose plan waits for a split to be answered: one the calendar lists and nothing has answered (`split-expected`), a pair of splits that
 * may be one (`split-merge`) or an assumed split that breaks the books (`split-books`). The day's reference price is not stored here: the pass's step has tried
 * both sources for the ticker before the loop, so the orders that go out once the split is answered are final when a price was found. A
 * pass that is not the last retries (the provider may report the split); the last gives the day up with a skipped row, no hold and a
 * message. `replan`: the split was answered while the pass waited, so the run is to be planned as an unblocked one; no later pass would do it.
 */
async function waitingDay(deps: DayDeps, run: IbRunRow, today: ISODate, final: boolean, reason: SplitWait): Promise<Outcome | 'replan'> {
  if (final) return skippedDay(deps, run.id, today, reason)
  console.log('ib morning: the plan waits for a split to be answered, will retry:', { runId: run.id, ticker: run.ticker, reason })
  return 'failed'
}

/** A run whose plan is blocked by a pre-market jump: paused with a hold and the message, outside the run lock (`pauseForJump` takes it). */
async function holdForJump(deps: DayDeps, id: number, today: ISODate, block: Extract<IbSplitBlock, { kind: 'jump' }>): Promise<Outcome> {
  const held = await pauseForJump(deps.repos, id, today, block)
  if (!held) return 'nothing'
  await notifyDay(deps, id, renderIbSplitHold(held.view, deps.digestLang), 'ib-split')
  return 'paused'
}

/** One `paused` row per run and day, for a run the owner paused or that a hold covers. */
function pausedDay(repos: DayRepoSurface, id: number, today: ISODate): Promise<Outcome> {
  return withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'paused') return 'nothing'
    if (!(await repos.ibDayLogRepo.latestForDate(id, today, ['paused']))) await logPaused(repos, run, today)
    return 'paused'
  })
}

/**
 * A day with no orders: one skipped log row, a hold for today only when the data is missing or cannot be used, and a message.
 * With a split pending the stored close is on the old basis, so the row is logged as a day without its last close.
 * A run that waits to be settled is also told what it waits on, with the buttons that settle it. A run that waits for a split the calendar
 * lists is told which one, and so is a run that waits on a pair of splits or on an assumed split that breaks its books (no hold: nothing is
 * wrong with the data, the run goes on when the split is answered). The day's plan is read with no stored reference, so it holds no jump block.
 */
function skippedDay(deps: DayDeps, id: number, today: ISODate, reason: SplitWait): Promise<Outcome | 'replan'>
function skippedDay(deps: DayDeps, id: number, today: ISODate, reason: IbSkipReason): Promise<Outcome>
async function skippedDay(deps: DayDeps, id: number, today: ISODate, reason: IbSkipReason): Promise<Outcome | 'replan'> {
  const { repos } = deps
  const unusable = reason === 'no-data' || reason === 'split-pending'
  const step = await withRunLock(id, async () => {
    const fresh = await repos.ibRunRepo.get(id)
    if (!fresh || fresh.status !== 'active') return null
    if (await repos.ibDayLogRepo.latestForDate(id, today, ['skipped'])) return null
    const { parts, cycle, morning: replayed, waiting } = await ensureCycle(fresh, repos, today)
    const morning = reason === 'split-pending' ? { ...replayed, lastClose: null } : replayed
    const assumed = assumedForPlan(assumption(parts, cycle), today)
    const expectedSplit = await expectedSplitFor(parts, repos, today)
    const plan = planView({
      run: fresh, cycle, morning, storedRef: null, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle), ...assumed, expectedSplit,
      splitBlock: splitBlockFor(parts, null, morning, today, today), splitMismatches: splitMismatchViews(parts, cycle),
    })
    // A press queued between the plan and this lock may have settled the run: the cycle is open and its orders went out or will.
    // The same holds for a split that was answered or a calendar entry that was dismissed in between: with no orders sent for today the run
    // is not skipped but planned, as an unblocked run is.
    if (reason === 'unsettled' || reason === 'split-expected' || reason === 'split-merge' || reason === 'split-books') {
      const sent = () => repos.ibDayLogRepo.latestForDate(id, today, SENT_KINDS)
      if (plan.blocked === reason) {
        if (await sent()) return null
      } else if (reason === 'unsettled' || (await sent())) {
        return null
      } else {
        return 'replan' as const
      }
    }
    if (unusable) await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: nextTradingDay(today), reason: 'no-data' })
    await repos.ibDayLogRepo.insert(logRow('skipped', id, cycle.seq, plan))
    return { run: fresh, plan }
  })
  if (!step) return 'nothing'
  if (step === 'replan') return step
  const view = { runId: id, name: step.run.name, ticker: step.run.ticker, date: today }
  const text = reason === 'unsettled'
    ? waitingNotice(view, step.plan, deps)
    : renderIbSkipped({ ...view, reason, expected: step.plan.expectedSplit ?? undefined, split: splitBlockLine(step.plan.splitBlock) ?? undefined }, deps.digestLang)
  await notifyDay(deps, id, text, 'ib-skipped')
  return 'skipped'
}

/** The skip line of a waiting run, the assumed splits and days of its plan as the orders message words them, and their buttons. */
export function waitingNotice(view: { runId: number; name: string; ticker: string; date: ISODate }, plan: IbPlanView, deps: DayDeps): NoticeText {
  return ibOrdersNotice(view.runId, renderIbWaiting({ ...view, ...assumedLinesOf(plan) }, deps.digestLang), plan, deps.digestLang)
}
