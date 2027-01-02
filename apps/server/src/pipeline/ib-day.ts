import { isTradingDay, type ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { marketOpenMarked } from '../domain/ib/closed-answer'
import { closeFixedOf, dayStateOf } from '../domain/ib/day-plan'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbPassKind } from '../domain/ib/session-close'
import { pauseDepsOf } from '../domain/split-pause-types'
import { noticeChangedRuns } from '../wire/ib-books-notices'
import { cancelAgain } from '../wire/ib-day-cancel'
import { cancelDueDays } from '../wire/ib-due-cancels'
import { noticeSplitFractions } from '../wire/ib-split-fraction'
import { openSplitEvents } from '../wire/split-events'
import { lookForJumps } from '../wire/split-jump'
import { fetchCloseOutcome, type CloseOutcome } from './close'
import { anyLiveRun } from './close-catchup'
import type { DayDeps } from './day'
import { unsentAtFinal, servedToday } from './ib-day-skip'
import { processRun } from './ib-day-run'
import { marketClosedToday, type IbClosedTell } from './ib-market-closed'
import { ibMorningBusy, ibMorningIdle, noticeOnce, registerPass } from './ib-morning-state'
import { notifyDay } from './notify'
import { sendPauseLines } from './split-hold-step'

export { ibMorningBusy, ibMorningIdle }
export { waitingNotice } from './ib-day-skip'
export type { IbPassKind }

type Counts = { sent: number; paused: number; skipped: number; waiting: number; failed: number }
/**
 * `idle`: a `retry` or `final` pass with every run served; `over`: a slot after the cutoff (`runIbSlot` answers it, no pass runs);
 * `market-closed`: the outside calendar says the market is closed today, no run is marked "The market is open", and the pass served nothing
 * (a cancelled day's cancel message that reached no chat is still repeated).
 */
export type IbMorningResult = 'closed' | 'idle' | 'over' | 'market-closed' | Counts
/**
 * What a pass does before it plans, in this order after the run list and the outside calendar: the paused runs' daily lines (first of all), the
 * price look and the split events, which pause every run a split stops, and the cancels still owed. Injected so that a test sees the calls.
 */
export interface IbMorningSteps {
  sendPauseLines: typeof sendPauseLines; lookForJumps: typeof lookForJumps; openSplitEvents: typeof openSplitEvents; cancelDueDays: typeof cancelDueDays
}
export const IB_MORNING_STEPS: IbMorningSteps = { sendPauseLines, lookForJumps, openSplitEvents, cancelDueDays }

/**
 * The 04:30 job (and its 05:00, 06:00 and half-hourly retries until the day's cutoff): the day's orders of every active IB run, sent once, with a daily log row.
 * A run whose orders already went out today, by an earlier pass or by a resend, is left alone.
 * Every pass first sends the daily lines of the paused runs (`sendPauseLines`, once a day from 07:30), then looks at the price and stops the
 * runs a split applies to (`lookForJumps`, `openSplitEvents`, of every strategy) and does the cancels still owed (`cancelDueDays`); the runs
 * are listed again after these. It then asks the provider about each active or paused run's ticker, so a split reported this morning is
 * recorded before any run is planned.
 * While a reported split could not be recorded, no run on that ticker is planned: its stored prices are still on the old basis.
 * A run on a ticker whose split the calendar lists and nothing has answered is not planned either (`split-expected`), whatever its closes.
 * The same holds for a plan blocked by a pair of splits that may be one (`split-merge`) or by an assumed split that breaks the books
 * (`split-books`). A plan blocked by a jump (`split-jump`), by a price that does not fit a split the run counts (`price-old-terms`) or a split open on a
 * run that is not paused writes nothing and counts `failed`.
 * The first pass that finds a run blocked writes its skipped day (one row, a day hold for the reasons that hold the day, one message); later
 * passes count it `waiting` and write nothing (`failed` is an error or a run unblocked twice). A `retry` or `final` pass (from 07:00) serves only the runs not served yet (`servedToday`),
 * asks the provider only for their tickers, and answers `idle` with none left; `early` passes (04:30, 05:00, 06:00) list every run.
 * The `final` pass, after serving, sends `ib-unsent-final` to each run still holding its day (`unsentAtFinal`). Last, every pass that serves or
 * finds every run served raises the plain notice (`noticeChangedRuns`), for one that reached no chat before. A run's error message and the
 * list's go once a day (`noticeOnce`); every failure is logged.
 * On a day the outside calendar calls closed, a pass serves only the runs the owner marked "The market is open" today, a run paused since included.
 * With `only` it is that run's pass and nothing else (`openMarket`): the outside calendar is not asked, no message for the day as a whole is sent
 * (no daily lines either), and the price look and the split events are of its ticker.
 */
export function runIbMorning(deps: DayDeps, opts: { kind: IbPassKind; only?: number }, steps: IbMorningSteps = IB_MORNING_STEPS): Promise<IbMorningResult> {
  return registerPass(ibMorningPass(deps, opts, steps))
}

async function ibMorningPass(deps: DayDeps, opts: { kind: IbPassKind; only?: number }, steps: IbMorningSteps): Promise<IbMorningResult> {
  const { only } = opts
  const today = deps.today()
  if (!isTradingDay(today)) return 'closed'
  // A pass that ends before the split events calls this again, to send the lines it held back for messages that will not follow.
  const lines = async (messagesFollow: (ticker: string) => boolean): Promise<void> => {
    if (only === undefined) await steps.sendPauseLines(deps, { messagesFollow }).catch((e) => console.error('ib morning pause lines failed:', String(e)))
  }
  await lines(() => true)
  const counts: Counts = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
  const first = await listRuns(deps, today, only)
  if (first === null) {
    await lines(() => false)
    return { ...counts, failed: 1 }
  }
  const late = opts.kind !== 'early'
  let marked: Set<number> | null = null
  // The outside calendar is asked while some run of any strategy is active or paused; only `remoteOpen === false` holds the pass (no row,
  // no hold, no request), for every run with no "The market is open" mark. A pass with no IB run of its own holds nothing and tells nobody:
  // the 07:30 morning's `warn-conflict` does.
  // The owner is told only while some unmarked listed run is not served today (`ib-market-closed-some` when another has orders out): a late "closed" answer after the orders went out says nothing.
  // A pass for one run is the owner's own word that the market is open, so it asks nothing.
  if (only === undefined && (first.length > 0 || (await anyLiveRun(deps))) && (await marketClosedToday(deps, today, () => closedTell(deps, first, today)))) {
    const kept = new Set<number>()
    const told = new Set<string>()
    for (const run of first) {
      if (await markedOrUnknown(deps, run, today)) kept.add(run.id)
      else if (await repeatOwed(deps, steps, run, today)) told.add(normTicker(run.ticker))
    }
    if (kept.size === 0) {
      await lines((ticker) => told.has(normTicker(ticker)))
      if (late && (await unserved(deps, first, today)).length === 0) await endServed(deps, opts.kind, first, today)
      return 'market-closed'
    }
    marked = kept
  }
  const ticker = only === undefined ? undefined : first[0]?.ticker
  if (only === undefined || ticker !== undefined) {
    // The pass goes on without the look: the plan's own jump block and the check under the lock still guard each day.
    await steps.lookForJumps(deps, ticker === undefined ? undefined : [ticker]).catch(async (e) => {
      console.error('ib morning price look failed:', String(e))
      if (only === undefined && noticeOnce(deps.repos, `look-error|${today}`, today)) await notifyDay(deps, null, t('ib-warn-look-error', langOf(deps.digestLang)), 'ib-look-error')
    })
    await steps.openSplitEvents(pauseDepsOf(deps), ticker)
  }
  await steps.cancelDueDays(pauseDepsOf(deps), only)
  // Listed again: the steps above change a run's status.
  const again = await listRuns(deps, today, only)
  if (again === null) return { ...counts, failed: 1 }
  const listed = marked === null ? again : again.filter((r) => marked.has(r.id))
  const runs = late ? await unserved(deps, listed, today) : listed
  if (late && runs.length === 0) {
    await endServed(deps, opts.kind, listed, today)
    return 'idle'
  }
  const pending = await askForSplits(deps, runs, today)
  await noticeSplitFractions(deps, runs, today, pending)
  const asked = new Map<string, Promise<CloseOutcome>>()
  for (const run of runs) {
    const outcome = await processRun(deps, run, today, { late, splitPending: pending.has(normTicker(run.ticker)), asked })
    if (outcome !== 'nothing') counts[outcome]++
  }
  if (opts.kind === 'final') await unsentAtFinal(deps, listed, today)
  await noticeChangedRuns(deps, listed)
  return counts
}

/** The active and paused runs of the pass; null, with the day's message once, when they cannot be listed. */
async function listRuns(deps: DayDeps, today: ISODate, only: number | undefined): Promise<IbRunRow[] | null> {
  try {
    return (await deps.repos.ibRunRepo.list()).filter((r) => (r.status === 'active' || r.status === 'paused') && (only === undefined || r.id === only))
  } catch (e) {
    console.error('ib morning run list failed:', String(e))
    if (only === undefined && noticeOnce(deps.repos, `list-error|${today}`, today)) await notifyDay(deps, null, t('ib-warn-list-error', langOf(deps.digestLang)), 'ib-list-error')
    return null
  }
}

/** The runs of `runs` not served today (`servedOrUnknown`). */
async function unserved(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<IbRunRow[]> {
  const open: IbRunRow[] = []
  for (const run of runs) if (!(await servedOrUnknown(deps, run, today))) open.push(run)
  return open
}

/** What a `retry` or `final` pass with every run served still does. */
async function endServed(deps: DayDeps, kind: IbPassKind, listed: readonly IbRunRow[], today: ISODate): Promise<void> {
  if (kind === 'final') await unsentAtFinal(deps, listed, today)
  await noticeChangedRuns(deps, listed)
}

/**
 * What a closed answer tells: null when every listed run without the mark is served today (`servedOrUnknown`); else `ib-market-closed-some`
 * when some listed run has orders out today (its limit part is fixed, whatever the delivery; a `paused` or `skipped` row does not count, though
 * it serves the run), else `ib-market-closed`. `waiting`: the unserved, unmarked active runs a press can still start (`startable`).
 */
async function closedTell(deps: DayDeps, listed: readonly IbRunRow[], today: ISODate): Promise<IbClosedTell | null> {
  const open: IbRunRow[] = []
  for (const run of listed) if (!(await markedOrUnknown(deps, run, today)) && !(await servedOrUnknown(deps, run, today))) open.push(run)
  if (open.length === 0) return null
  const waiting: IbRunRow[] = []
  for (const run of open) if (run.status === 'active' && (await startable(deps, run, today))) waiting.push(run)
  for (const run of listed) if (await sentToday(deps, run, today)) return { key: 'ib-market-closed-some', waiting }
  return { key: 'ib-market-closed', waiting }
}

/** Whether "The market is open" would run the day (`closeFixedOf` does not hold); a read that fails counts as yes. */
async function startable(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<boolean> {
  try {
    return !closeFixedOf(await dayStateOf(deps.repos, run.id, today, nyNowOf(deps).time))
  } catch (e) {
    console.error('ib morning waiting check failed:', { runId: run.id }, String(e))
    return true
  }
}

/**
 * A closed answer holds a run's orders, not what it is still owed: a pause message that reached no chat (`openSplitEvents`, which also voids the
 * orders out), and a cancelled day's untold message. Answers whether the split events of its ticker were run.
 */
async function repeatOwed(deps: DayDeps, steps: IbMorningSteps, run: IbRunRow, today: ISODate): Promise<boolean> {
  let ran = false
  try {
    const events = await deps.repos.splitEventRepo.listForRun(run.id)
    if (events.some((e) => e.closedAt === null && e.toldAt === null)) {
      ran = true
      await steps.openSplitEvents(pauseDepsOf(deps), run.ticker)
    }
    if ((await dayStateOf(deps.repos, run.id, today, nyNowOf(deps).time)).cancelled) await cancelAgain(pauseDepsOf(deps), run, today)
  } catch (e) {
    console.error('ib morning owed messages failed:', { runId: run.id }, String(e))
  }
  return ran
}

/** `marketOpenMarked`, with a read that fails counted as no mark: on a closed day nothing is sent on a guess. */
async function markedOrUnknown(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<boolean> {
  try {
    return await marketOpenMarked(deps.repos, run.id, today)
  } catch (e) {
    console.error('ib morning mark check failed:', { runId: run.id }, String(e))
    return false
  }
}

/** Whether orders went out for the run today: the day's limit part is fixed; a read that fails counts as none. */
async function sentToday(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<boolean> {
  try {
    return (await dayStateOf(deps.repos, run.id, today, nyNowOf(deps).time)).limit
  } catch (e) {
    console.error('ib morning sent check failed:', { runId: run.id }, String(e))
    return false
  }
}

/** `servedToday`, with a read that fails counted as not served: the run goes through `processRun`, which reports a failure of its own. */
async function servedOrUnknown(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<boolean> {
  try {
    return await servedToday(deps.repos, run, today, nyNowOf(deps).at)
  } catch (e) {
    console.error('ib morning served check failed:', { runId: run.id }, String(e))
    return false
  }
}

/**
 * One last-close request per distinct ticker (`normTicker`) of the active and paused runs: the splits the answer reports are handed to the recorder.
 * Answers the tickers with a reported split that could not be recorded; with the provider unreachable, those with a split stored as pending.
 * Otherwise the job goes on with what is stored, and a run still without its last close asks again in its own turn. Never throws.
 */
async function askForSplits(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<Set<string>> {
  const pending = new Set<string>()
  for (const ticker of new Set(runs.filter((r) => r.status === 'active' || r.status === 'paused').map((r) => normTicker(r.ticker)))) {
    if (await askTickerSplits(deps, ticker, today)) pending.add(ticker)
  }
  return pending
}

/** The pass's split step for one ticker: the last close and its splits asked, a reported split recorded; true while one is pending. Never throws. */
export async function askTickerSplits(deps: DayDeps, ticker: string, today: ISODate): Promise<boolean> {
  return (await fetchCloseOutcome(deps, ticker, today)).splitsPending
}
