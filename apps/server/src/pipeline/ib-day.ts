import { isTradingDay, type ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import type { IbPassKind } from '../domain/ib/session-close'
import { noticeChangedRuns } from '../wire/ib-books-notices'
import { cancelDueDays } from '../wire/ib-due-cancels'
import { noticeSplitFractions } from '../wire/ib-split-fraction'
import { storePassPrices } from '../wire/ib-price-today'
import { fetchCloseOutcome, type CloseOutcome } from './close'
import { anyLiveRun } from './close-catchup'
import type { DayDeps } from './day'
import { unsentAtFinal, servedToday } from './ib-day-skip'
import { cancelDepsOf, processRun } from './ib-day-run'
import { marketClosedToday, type IbClosedTell } from './ib-market-closed'
import { ibMorningBusy, ibMorningIdle, noticeOnce, registerPass } from './ib-morning-state'
import { notifyDay } from './notify'

export { ibMorningBusy, ibMorningIdle }
export { waitingNotice } from './ib-day-skip'
export type { IbPassKind }

type Counts = { sent: number; paused: number; skipped: number; waiting: number; failed: number }
/**
 * `idle`: a `retry` or `final` pass with every run served; `over`: a slot after the cutoff (`runIbSlot` answers it, no pass runs);
 * `market-closed`: the outside calendar says the market is closed today, and the pass served nothing.
 */
export type IbMorningResult = 'closed' | 'idle' | 'over' | 'market-closed' | Counts
/**
 * The 04:30 job (and its 05:00, 06:00 and half-hourly retries until the day's cutoff): the day's orders of every active IB run, sent once, with a daily log row.
 * A run whose orders already went out today, by an earlier pass or by a resend, is left alone.
 * Every pass first asks the provider about each active or paused run's ticker, so a split reported this morning is recorded before any run is planned.
 * While a reported split could not be recorded, no run on that ticker is planned: its stored prices are still on the old basis.
 * A run on a ticker whose split the calendar lists and nothing has answered is not planned either (`split-expected`), whatever its closes.
 * The same holds for a plan blocked by a pair of splits that may be one (`split-merge`) or by an assumed split that breaks the books
 * (`split-books`); a plan blocked by a pre-market jump (`split-jump`) pauses the run with a hold and a message.
 * The first pass that finds a run blocked writes its skipped day (one row, a day hold for the reasons that hold the day, one message); later
 * passes count it `waiting` and write nothing (`failed` is an error or a run unblocked twice). A `retry` or `final` pass (from 07:00) serves only the runs not served yet (`servedToday`),
 * asks the provider only for their tickers, and answers `idle` with none left; `early` passes (04:30, 05:00, 06:00) list every run.
 * The `final` pass, after serving, sends `ib-unsent-final` to each run still holding its day (`unsentAtFinal`). Last, every pass that serves or
 * finds every run served raises the plain notice (`noticeChangedRuns`), for one that reached no chat before. A run's error message and the
 * list's go once a day (`noticeOnce`); every failure is logged.
 */
export function runIbMorning(deps: DayDeps, opts: { kind: IbPassKind }): Promise<IbMorningResult> {
  return registerPass(ibMorningPass(deps, opts))
}

async function ibMorningPass(deps: DayDeps, opts: { kind: IbPassKind }): Promise<IbMorningResult> {
  const today = deps.today()
  if (!isTradingDay(today)) return 'closed'
  // Before the runs are listed: a hold done now changes a run's status.
  await cancelDueDays(cancelDepsOf(deps))
  const counts: Counts = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
  let runs: IbRunRow[]
  try {
    runs = (await deps.repos.ibRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')
  } catch (e) {
    console.error('ib morning run list failed:', String(e))
    if (noticeOnce(deps.repos, `list-error|${today}`, today)) await notifyDay(deps, null, t('ib-warn-list-error', langOf(deps.digestLang)), 'ib-list-error')
    return { ...counts, failed: 1 }
  }
  const late = opts.kind !== 'early'
  const listed = runs
  if (late) {
    const open: IbRunRow[] = []
    for (const run of runs) if (!(await servedOrUnknown(deps, run, today))) open.push(run)
    if (open.length === 0) {
      if (opts.kind === 'final') await unsentAtFinal(deps, listed, today)
      await noticeChangedRuns(deps, listed)
      return 'idle'
    }
    runs = open
  }
  // The outside calendar is asked while some run of any strategy is active or paused; only `remoteOpen === false` holds the pass (no row,
  // no hold, no request). A pass with no IB run of its own holds nothing and tells nobody: the 07:30 morning's `warn-conflict` does.
  // The owner is told only while some listed run has no sent row today (`ib-market-closed-some` when another was served): a late "closed" answer after the orders went out says nothing.
  if ((runs.length > 0 || (await anyLiveRun(deps))) && (await marketClosedToday(deps, today, await closedTell(deps, listed, today)))) return 'market-closed'
  const pending = await askForSplits(deps, runs, today)
  await noticeSplitFractions(deps, runs, today, pending)
  await storePassPrices(deps, runs, listed, pending)
  const asked = new Map<string, Promise<CloseOutcome>>()
  for (const run of runs) {
    const outcome = await processRun(deps, run, today, { late, splitPending: pending.has(normTicker(run.ticker)), asked })
    if (outcome !== 'nothing') counts[outcome]++
  }
  if (opts.kind === 'final') await unsentAtFinal(deps, listed, today)
  await noticeChangedRuns(deps, listed)
  return counts
}

/**
 * What a closed answer tells: null when every listed run is served today (`servedOrUnknown`); else `ib-market-closed-some` when some listed run
 * has a sent orders row of today (`SENT_KINDS`, any delivery; a `paused` or `skipped` row does not count, though it serves the run), else `ib-market-closed`.
 */
async function closedTell(deps: DayDeps, listed: readonly IbRunRow[], today: ISODate): Promise<IbClosedTell | null> {
  let served = 0
  for (const run of listed) if (await servedOrUnknown(deps, run, today)) served++
  if (served === listed.length) return null
  for (const run of listed) if (await sentToday(deps, run, today)) return 'ib-market-closed-some'
  return 'ib-market-closed'
}

/** Whether orders went out for the run today: its newest `SENT_KINDS` row of today exists; a read that fails counts as none. */
async function sentToday(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<boolean> {
  try {
    return (await deps.repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) !== null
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
