import { isTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import { renderIbOrders, renderIbPausedDay, renderIbSplitHold } from '@st/telegram/ib'
import { t } from '@st/telegram/i18n'
import { assumption } from '../domain/ib/assumed'
import { assumedForPlan } from '../domain/ib/assumed-views'
import { ensureCycle } from '../domain/ib/cycles'
import { epochSeconds, logRow, ordersViewOf } from '../domain/ib/day-log'
import { expectedSplitFor, expectedSplitNow } from '../domain/ib/expected-split'
import type { IbHoldEvidence, IbRunRow } from '../domain/ib/repo-types'
import { dayDelivery, provisionalOnly } from '../domain/ib/delivery'
import { ibNowOf } from '../domain/ib/order-day'
import { guardPending, liftDayHold, resendIfChanged } from '../domain/ib/resend'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { closeOn, splitSuspected } from '../domain/ib/split-check'
import type { IbPassKind } from '../domain/ib/session-close'
import { splitBlockFor, type IbSplitBlock } from '../domain/ib/split-block'
import { logPaused, pauseForJump, pauseForSplit } from '../domain/ib/split-hold'
import { assumedSplitViews, splitMismatchViews } from '../domain/ib/split-views'
import { planView } from '../domain/ib/view'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn } from '../domain/send-turns'
import { sendIbOrders, sendIbOrdersFrom } from '../wire/ib-orders'
import { noticeSplitFractions } from '../wire/ib-split-fraction'
import { finalizePass } from '../wire/ib-premarket'
import { fetchClose, fetchCloseOutcome } from './close'
import { anyLiveRun } from './close-catchup'
import type { DayDeps } from './day'
import { skippedDay, servedToday, unsentAtFinal, type IbOutcome } from './ib-day-skip'
import { marketClosedToday } from './ib-market-closed'
import { ibMorningBusy, ibMorningIdle, noticeOnce, registerPass } from './ib-morning-state'
import { notifyDay } from './notify'

export { ibMorningBusy, ibMorningIdle }
export { waitingNotice } from './ib-day-skip'
export type { IbPassKind }

type Counts = { sent: number; paused: number; skipped: number; failed: number }
/**
 * `idle`: a `retry` or `final` pass with every run served; `over`: a slot after the cutoff (`runIbSlot` answers it, no pass runs);
 * `market-closed`: the outside calendar says the market is closed today, and the pass served nothing.
 */
export type IbMorningResult = 'closed' | 'idle' | 'over' | 'market-closed' | Counts
type Outcome = IbOutcome

/**
 * The 04:30 job (and its 05:00, 06:00 and half-hourly retries until the day's cutoff): the day's orders of every active IB run, sent once, with a daily log row.
 * A run whose orders already went out today, by an earlier pass or by a resend, is left alone.
 * Every pass first asks the provider about each active run's ticker, so a split reported this morning is recorded before any run is planned.
 * While a reported split could not be recorded, no run on that ticker is planned: its stored prices are still on the old basis.
 * A run on a ticker whose split the calendar lists and nothing has answered is not planned either (`split-expected`), whatever its closes.
 * The same holds for a plan blocked by a pair of splits that may be one (`split-merge`) or by an assumed split that breaks the books
 * (`split-books`); a plan blocked by a pre-market jump (`split-jump`) pauses the run with a hold and a message.
 * The first pass that finds a run blocked writes its skipped day (one row, a day hold for the reasons that hold the day, one message); later
 * passes count it `failed` and write nothing. A `retry` or `final` pass (from 07:00) serves only the runs not served yet (`servedToday`),
 * asks the provider only for their tickers, and answers `idle` with none left; `early` passes (04:30, 05:00, 06:00) list every run.
 * The `final` pass, after serving, sends `ib-unsent-final` to each run still holding its day (`unsentAtFinal`). A run's error message and the
 * list's go once a day (`noticeOnce`); every failure is logged.
 */
export function runIbMorning(deps: DayDeps, opts: { kind: IbPassKind }): Promise<IbMorningResult> {
  return registerPass(ibMorningPass(deps, opts))
}

async function ibMorningPass(deps: DayDeps, opts: { kind: IbPassKind }): Promise<IbMorningResult> {
  const today = deps.today()
  if (!isTradingDay(today)) return 'closed'
  const counts: Counts = { sent: 0, paused: 0, skipped: 0, failed: 0 }
  let runs: IbRunRow[]
  try {
    runs = (await deps.repos.ibRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')
  } catch (e) {
    console.error('ib morning run list failed:', String(e))
    if (noticeOnce(deps.repos, `list-error|${today}`, today)) await notifyDay(deps, null, t('ib-warn-list-error', deps.digestLang), 'ib-list-error')
    return { ...counts, failed: 1 }
  }
  const late = opts.kind !== 'early'
  const listed = runs
  if (late) {
    const open: IbRunRow[] = []
    for (const run of runs) if (!(await servedOrUnknown(deps, run, today))) open.push(run)
    if (open.length === 0) {
      if (opts.kind === 'final') await unsentAtFinal(deps, listed, today)
      return 'idle'
    }
    runs = open
  }
  // The outside calendar is asked while some run of any strategy is active or paused; only `remoteOpen === false` holds the pass (no row,
  // no hold, no request). A pass with no IB run of its own holds nothing and tells nobody: the 07:30 morning's `warn-conflict` does.
  // The owner is told only while some listed run has no sent row today: a late "closed" answer after the orders went out says nothing.
  if ((runs.length > 0 || (await anyLiveRun(deps))) && (await marketClosedToday(deps, today, await anyUnserved(deps, runs, today)))) return 'market-closed'
  const pending = await askForSplits(deps, runs, today)
  await noticeSplitFractions(deps, runs, today, pending)
  await finalizePass(deps, runs, pending)
  for (const run of runs) {
    const outcome = await processRun(deps, run, today, { late, splitPending: pending.has(run.ticker) })
    if (outcome !== 'nothing') counts[outcome]++
  }
  if (opts.kind === 'final') await unsentAtFinal(deps, listed, today)
  return counts
}

/** Whether some run of the list is not served today (`servedOrUnknown`); a late pass lists only such runs. */
async function anyUnserved(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<boolean> {
  for (const run of runs) if (!(await servedOrUnknown(deps, run, today))) return true
  return false
}

/** `servedToday`, with a read that fails counted as not served: the run goes through `processRun`, which reports a failure of its own. */
async function servedOrUnknown(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<boolean> {
  try {
    return await servedToday(deps.repos, run, today)
  } catch (e) {
    console.error('ib morning served check failed:', { runId: run.id }, String(e))
    return false
  }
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

/**
 * `late`: a `retry` or `final` pass, where the `missing` trigger of the split check counts; `splitPending`: the pass-start request reported a
 * split of the run's ticker that could not be recorded; `retried`: the run was planned once more in this pass already.
 */
interface Pass { late: boolean; splitPending: boolean; retried?: boolean }

async function processRun(deps: DayDeps, run: IbRunRow, today: ISODate, pass: Pass): Promise<Outcome> {
  try {
    return await planRun(deps, run, today, pass)
  } catch (e) {
    console.error('ib morning run failed:', { runId: run.id, ticker: run.ticker }, String(e))
    if (noticeOnce(deps.repos, `run-error|${run.id}|${today}`, today)) {
      await notifyDay(deps, run.id, t('ib-warn-run-error', deps.digestLang, { id: run.id, ticker: run.ticker }), 'run-error')
    }
    return 'failed'
  }
}

async function planRun(deps: DayDeps, listed: IbRunRow, today: ISODate, pass: Pass): Promise<Outcome> {
  const { splitPending } = pass
  const { repos } = deps
  // A run that was blocked when the pass looked and is not any more under the skip's lock is planned once more in this pass; the second
  // time `skippedDay` writes the skip from the plan it reads, or counts the run `failed` for the next pass.
  const afterWaiting = async (outcome: Outcome | 'replan'): Promise<Outcome> =>
    outcome === 'replan' ? planRun(deps, listed, today, { ...pass, retried: true }) : outcome
  if (await repos.ibDayLogRepo.latestForDate(listed.id, today, SENT_KINDS)) return sendAgain(deps, listed, today)
  if (listed.status === 'paused') return pausedDay(deps, listed.id, today)
  // The stored prices are on the old basis until the split is recorded: `skippedDay` ensures the cycle, may insert a hold and logs a `skipped` row; no orders are planned for the run.
  if (splitPending) return afterWaiting(await skippedDay(deps, listed.id, today, 'split-pending', pass.retried))
  // A split the calendar lists and nothing has answered: the books are in pre-split shares, so no run on it is planned, whatever its closes.
  if (await expectedSplitNow(listed, repos, today)) return afterWaiting(await skippedDay(deps, listed.id, today, 'split-expected', pass.retried))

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
  if (splitSuspected({ closes, corrections, recorded, prev, prev2, late: pass.late })) {
    const prevClose = closeOn(closes, prev2)
    const evidence: IbHoldEvidence = lastClose !== null && prevClose !== null
      ? { splitTrigger: 'closes', priceBefore: prevClose, priceAfter: lastClose }
      : { splitTrigger: 'missing', priceBefore: null, priceAfter: null }
    const run = await pauseForSplit(repos, listed.id, today, evidence)
    if (!run) return 'nothing'
    const view = { runId: run.id, name: run.name, ticker: run.ticker, prevDate: prev2, prevClose, lastDate: prev, lastClose }
    const provisional = await provisionalOnly(repos.ibDayLogRepo, run.id, today)
    await notifyDay(deps, run.id, renderIbSplitHold({ ...view, provisional }, deps.digestLang), 'ib-split')
    return 'paused'
  }
  if (lastClose === null) return afterWaiting(await skippedDay(deps, listed.id, today, 'no-data', pass.retried))

  // Inside a pass only the step before the loop stores the day's price (the request, else the stored 04:00 candle); the loop only reads it,
  // and with none stored the plan is provisional. A price that appears meanwhile is stored by the next pass's step or candle run, which
  // replaces every provisional run on the ticker once.
  // The stored row is read under the run lock, right before the plan: a price stored meanwhile by the candle job's reference step, which then
  // finds nothing sent and sends nothing, is in the plan, and the row is final and not one nobody replaces.
  const step = await withRunLock(listed.id, async () => {
    const run = await repos.ibRunRepo.get(listed.id)
    if (!run || run.status !== 'active') return null
    if (await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) return null
    const ref = await repos.ibRefPriceRepo.get(listed.ticker, today)
    const { parts, cycle, morning, waiting, waitingClose } = await ensureCycle(run, repos, today)
    const assumed = assumedForPlan(assumption(parts, cycle), today)
    const expectedSplit = await expectedSplitFor(parts, repos, today)
    const splitBlock = splitBlockFor(parts, ref, morning, today, today)
    const plan = planView({
      run, cycle, morning, storedRef: ref, date: today, waiting, waitingClose, assumedSplits: assumedSplitViews(parts, cycle), ...assumed, expectedSplit, splitBlock,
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
    const logId = await repos.ibDayLogRepo.insert(logRow('morning', run.id, cycle.seq, plan, epochSeconds(deps.now)))
    const logged = await guardPending(repos, logId, async () => {
      await liftDayHold(repos, run.id, today)
      return { logId, chunks, turn: takeSendTurn(repos, run.id) }
    })
    return { outcome: 'sent' as const, run, logged, plan }
  })
  if (!step) return 'nothing'
  if (step.outcome === 'sent') {
    try {
      await sendIbOrdersFrom(repos.ibDayLogRepo, step.run.id, step.logged, () => ({
        deps: { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }, plan: step.plan, lang: deps.digestLang,
      }))
    } finally {
      step.logged.turn.done()
    }
    return 'sent'
  }
  if (step.outcome === 'paused') return 'paused'
  if (step.outcome === 'jump') return holdForJump(deps, listed.id, today, step.block)
  return afterWaiting(await skippedDay(deps, listed.id, today, step.reason, pass.retried))
}

/**
 * A run whose orders went out today and whose newest orders message is a `morning` or `resend` row sent to no chat (`dayDelivery`): the day's
 * plan is logged as a `resend` row and sent again (`resendIfChanged` with `undelivered`; it answers null for a blocked plan or once another
 * message got through, and nothing is written then). `failed` when that send reaches no chat either, so that the next pass tries again.
 */
async function sendAgain(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<Outcome> {
  const { repos } = deps
  if (run.status !== 'active' || !(await dayDelivery(repos.ibDayLogRepo, run.id, today)).retry) return 'nothing'
  const fresh = await resendIfChanged(run, deps.digestLang, { repos, ...ibNowOf(deps) }, { undelivered: true })
  if (fresh === null) return 'nothing'
  try {
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
    const { delivery } = await sendIbOrders(notify, repos.ibDayLogRepo, run.id, fresh, fresh.plan, deps.digestLang)
    return delivery === 'none' ? 'failed' : 'sent'
  } finally {
    fresh.turn.done()
  }
}

/** A run whose plan is blocked by a pre-market jump: paused with a hold and the message, outside the run lock (`pauseForJump` takes it). */
async function holdForJump(deps: DayDeps, id: number, today: ISODate, block: Extract<IbSplitBlock, { kind: 'jump' }>): Promise<Outcome> {
  const held = await pauseForJump(deps.repos, id, today, block)
  if (!held) return 'nothing'
  const provisional = await provisionalOnly(deps.repos.ibDayLogRepo, id, today)
  await notifyDay(deps, id, renderIbSplitHold({ ...held.view, provisional }, deps.digestLang), 'ib-split')
  return 'paused'
}

/**
 * One `paused` row per run and day, for a run the owner paused or that a hold covers. The call that writes the row, with assumed days open,
 * sends the paused line once the lock is released (`ib-paused`; it carries no orders and is not logged in `ib_day_logs`).
 */
async function pausedDay(deps: DayDeps, id: number, today: ISODate): Promise<Outcome> {
  const { repos } = deps
  const line = await withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'paused') return null
    if (await repos.ibDayLogRepo.latestForDate(id, today, ['paused'])) return { days: 0, run }
    return { days: await logPaused(repos, run, today), run }
  })
  if (line === null) return 'nothing'
  if (line.days > 0) {
    await notifyDay(deps, id, renderIbPausedDay({ name: line.run.name, ticker: line.run.ticker, days: line.days }, deps.digestLang), 'ib-paused')
  }
  return 'paused'
}
