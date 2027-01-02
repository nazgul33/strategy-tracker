import { dayInfo, isCoveredYear, type ISODate } from '@st/calendar'
import type { MrParams } from '@st/strategies'
import { rollStaleMr, type BookingDeps } from '../domain/mr/booking'
import type { DayRepoSurface, RunRow } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import { openSplitFor, type OpenSplit } from '../domain/split-open'
import { pauseDepsOf } from '../domain/split-pause-types'
import { stopForFills } from '../domain/today-fills'
import { renderClosed, renderReminder } from '@st/telegram/digest'
import { renderTodayAnswer } from '@st/telegram/split-pause'
import { langOf, t } from '@st/telegram/i18n'
import type { LangSource } from '@st/telegram/i18n'
import type { CloseBar, PriceOfToday, SplitEvent } from '@st/market-data'
import type { RecordSplits } from '../market/splits'
import { fetchCheckedClose } from './close'
import { anyLiveRun, catchUpCloses } from './close-catchup'
import { computeAndSave, sendDigest } from './mr-day-plan'
import { sendMrTodayOrSplit, voidedForSplit, type MrTodayAnswer } from './mr-send-today'
import { notifyDay } from './notify'
import type { CaptureInflight } from '../wire/capture-inflight'
import { openSplitEvents } from '../wire/split-events'
import { lookForJumps } from '../wire/split-jump'
import type { PriceBarsDeps } from './price-bars'
import type { SplitCalendarDeps } from './split-calendar'
import { closeThrough, sendPauseLines } from './split-hold-step'
import type { SplitSweepDeps } from './split-sweep'
import { processVrRuns } from './vr-day'

/** Why a broker sweep runs: the 16:20 close job, the 20:10 evening job, the start-up, or a live stream notice. */
export type BrokerSweepReason = 'close' | 'evening' | 'startup' | 'notice'

export interface DayDeps {
  today: () => ISODate
  /** `splits`: the split events the provider reported with the close; `fetchClose` hands them to `recordSplits`. `high`: the high of the close's day, absent or null when the provider gave none. `bars`: every day of the answer, ascending, one per date; the days before the expected one go to `persistMissingCloses` */
  fetchLastClose: (ticker: string) => Promise<{ date: ISODate; close: bigint; high?: bigint | null; splits?: SplitEvent[]; bars?: CloseBar[] }>
  crossCheck: (date: ISODate) => Promise<{ agree: boolean; remoteOpen?: boolean; error?: string }>
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  allowedChatIds: string[]
  repos: DayRepoSurface
  params: (run: RunRow) => MrParams
  digestLang: LangSource
  /** optional: store the sanity-checked close for the price history chart, with the day's high when the answer carried one */
  persistClose?: (ticker: string, tradeDate: ISODate, close: bigint, high?: bigint | null) => Promise<void>
  /** optional: inserts the given finished days that are not stored (never updates one) and answers the dates inserted */
  persistMissingCloses?: (ticker: string, rows: CloseBar[]) => Promise<ISODate[]>
  /** optional: the trade date of the newest stored close of a ticker, or null; enables the close catch-up */
  latestStoredCloseDate?: (ticker: string) => Promise<ISODate | null>
  /** optional: the stored close dates of a ticker from `from` on, ascending; enables the close catch-up */
  storedCloseDates?: (ticker: string, from: ISODate) => Promise<ISODate[]>
  /** optional: the clock the VR hold ages Telegram questions with, and the evening close job's 16:30 guard reads; the real time by default */
  now?: () => Date
  /** optional: the price of today an IB run's reference price is read from; absent, null or a throw: the day's newest finished pre-market or regular candle, else the run has no orders until a price is found and nothing is stored */
  fetchPriceOfToday?: (ticker: string, date: ISODate) => Promise<PriceOfToday | null>
  /** optional: records a reported split together with a refresh of the stored prices; while one is pending the close counts as missing */
  recordSplits?: RecordSplits
  /** optional: the candle collector's job; absent, `runPriceBars` answers 'off' */
  priceBars?: PriceBarsDeps
  /** optional: the split calendar job's list, repository and settings; absent, `runSplitCalendar` answers 'off' */
  splitCalendar?: SplitCalendarDeps
  /** optional: the daily split sweep's provider read; absent, `sweepSplits` answers 'off' */
  splitSweep?: SplitSweepDeps
  /** optional: the screenshot reads running now; the VR morning job waits for them (at most the vision time limit plus 10 s) before it rolls a cycle */
  captureInflight?: CaptureInflight
  /** optional: asks again about the Telegram questions still parked; called once per morning when a VR run is held by one */
  remindParked?: () => Promise<void>
  /** optional: asks the Telegram questions whose send failed (never claims or reads a pinned photo); called at the end of every morning pipeline run, whatever it answers or throws */
  askUnasked?: () => Promise<void>
  /** optional: opens again the claimed screenshots no read is behind (a take-in step that threw after its write); called before the VR runs are walked, after the wait for reads */
  requeueStranded?: () => Promise<void>
  /** optional: claims each chat's pinned front screenshot and queues its read on the lane (never waited for); called after `requeueStranded`, before the wait for reads */
  takeInPinned?: () => Promise<void>
  /** optional: the wait between two checks of the reads in flight; real time by default (tests pass a fake) */
  sleep?: (ms: number) => Promise<void>
  /** optional: the account runs' broker sweep; absent, `runBrokerSweep` answers 'off' */
  broker?: { sweep(reason: BrokerSweepReason): Promise<string> }
}

export type MorningResult = 'weekend' | 'closed' | 'conflict' | 'data-error' | 'sent'

function weekday(t: ISODate): number {
  return new Date(t + 'T12:00:00Z').getUTCDay()
}

// 'skipped': the run stopped being active while the morning waited for its lock; it is neither planned nor counted.
type RunOutcome = 'completed' | 'failed' | 'skipped'

/** The split pause's part of the morning: before anything is planned, and the lines of the paused runs at its end. */
export interface MorningSteps { lookForJumps: typeof lookForJumps; openSplitEvents: typeof openSplitEvents; sendPauseLines: typeof sendPauseLines }

export async function runMorningPipeline(
  deps: DayDeps, steps: MorningSteps = { lookForJumps, openSplitEvents, sendPauseLines },
): Promise<MorningResult> {
  try {
    return await morningPipeline(deps, steps)
  } catch (e) {
    console.error('morning pipeline failed:', String(e))
    await notifyDay(deps, null, t('warn-pipeline-error', langOf(deps.digestLang)), 'pipeline-error')
    throw e
  } finally {
    // The end of every run, whatever it answered or threw (a weekend, a closed day, a conflict): a question whose send failed is asked again.
    await askUnaskedQuestions(deps)
    // A failure of the paused runs' lines is logged: it never replaces what the morning answered or threw.
    await steps.sendPauseLines(deps).catch((e) => console.error('morning pause lines failed:', String(e)))
  }
}

async function morningPipeline(deps: DayDeps, steps: MorningSteps): Promise<MorningResult> {
  const today = deps.today()

  // weekend guard (today() injectable)
  if (weekday(today) === 0 || weekday(today) === 6) {
    return 'weekend'
  }

  if (!isCoveredYear(today.slice(0, 4))) {
    await notifyDay(deps, null, t('calendar-uncovered', langOf(deps.digestLang), { year: today.slice(0, 4) }), 'calendar-uncovered')
  }

  const info = dayInfo(today)
  if (!info.open) {
    await notifyDay(deps, null, renderClosed(info, langOf(deps.digestLang)), 'closed')
    return 'closed'
  }

  // crosscheck: asked only while some run of any strategy is active or paused (the IB passes ask it too; the answer is shared)
  if (await anyLiveRun(deps)) {
    const cc = await deps.crossCheck(today)
    if (cc.agree === false) {
      await notifyDay(deps, null, t('warn-conflict', langOf(deps.digestLang)), 'conflict')
      return 'conflict'
    }
  }

  // A split stops its runs before anything is planned for them.
  await steps.lookForJumps(deps)
  await steps.openSplitEvents(pauseDepsOf(deps))

  // stale roll from last trading day: orders dated before today roll up. A failure is
  // logged and the morning carries on: orders the roll could not flip stay open and are
  // named on the morning a later roll flips them.
  try {
    await rollStaleMr(today, { repos: deps.repos, today } as BookingDeps)
  } catch (e) {
    console.error('stale roll failed:', String(e))
  }

  const runs = await deps.repos.runRepo.list()

  let numFailed = 0
  let numCompleted = 0
  for (const run of runs) {
    if (run.status !== 'active') continue
    const outcome = await processRun(deps, run, today)
    if (outcome === 'completed') numCompleted++
    else if (outcome === 'failed') numFailed++
  }

  const vr = await processVrRuns(deps, today)
  numCompleted += vr.completed
  numFailed += vr.failed

  await catchUpCloses(deps, today)

  return numFailed > 0 && numCompleted === 0 ? 'data-error' : 'sent'
}

// A strategy question whose send failed is asked again each trading morning, whatever the VR runs hold. Never throws.
async function askUnaskedQuestions(deps: DayDeps): Promise<void> {
  if (!deps.askUnasked) return
  try {
    await deps.askUnasked()
  } catch (e) {
    console.error('morning pipeline: asking the unasked strategy questions failed:', String(e))
  }
}

// One run never takes the others down: any throw is logged and warned about here.
async function processRun(deps: DayDeps, run: RunRow, today: ISODate): Promise<RunOutcome> {
  try {
    return await planRun(deps, run, today)
  } catch (e) {
    console.error('morning run failed:', { runId: run.id, ticker: run.ticker }, String(e))
    await notifyDay(deps, run.id, t('warn-run-error', langOf(deps.digestLang), { id: run.id, ticker: run.ticker }), 'run-error')
    return 'failed'
  }
}

async function splitStopped(deps: DayDeps, run: RunRow, split: OpenSplit): Promise<RunOutcome> {
  console.error('morning run stopped, a split is open and the run is not paused:', { runId: run.id, ticker: run.ticker })
  const lang = langOf(deps.digestLang)
  const { effectiveOn: day, numerator: num, denominator: den } = split
  const named = { id: run.id, ticker: run.ticker, day }
  const text = num === null || den === null ? t('warn-run-split-no-ratio', lang, named) : t('warn-run-split', lang, { ...named, num, den })
  await notifyDay(deps, run.id, text, 'run-error')
  return 'failed'
}

async function sayNoOrders(deps: DayDeps, run: RunRow, answer: Exclude<MrTodayAnswer, { kind: 'split-open' }>): Promise<void> {
  const lang = langOf(deps.digestLang)
  const text = `${t('status-run-line', lang, { id: run.id, ticker: run.ticker })}\n${renderTodayAnswer(answer, lang, run.ticker)}`
  await notifyDay(deps, run.id, text, 'no-orders')
}

// Rows of today that a split voided are no plan: what is owed for them is `sendMrToday`'s to decide, and he hears why when nothing goes out.
async function sendOverVoided(deps: DayDeps, run: RunRow): Promise<RunOutcome> {
  const answer = await sendMrTodayOrSplit(deps, run.id)
  if (answer.kind === 'split-open') return splitStopped(deps, run, answer.split)
  if (answer.kind === 'sent') return 'completed'
  if (answer.kind === 'none' && answer.why === 'inactive') return 'skipped'
  await sayNoOrders(deps, run, answer)
  return answer.kind === 'none' && answer.why === 'no-close' ? 'failed' : 'completed'
}

// A run with orders dated today is already planned: skip it and say so. It has its
// orders, so it counts as completed.
async function skipPlanned(deps: DayDeps, run: RunRow): Promise<RunOutcome> {
  console.log('morning run skipped, already planned today:', { runId: run.id, ticker: run.ticker })
  await notifyDay(deps, run.id, t('run-already-planned', langOf(deps.digestLang), { id: run.id, ticker: run.ticker }), 'already-planned')
  return 'completed'
}

async function planRun(deps: DayDeps, run: RunRow, today: ISODate): Promise<RunOutcome> {
  const todays = () => deps.repos.orderRepo.listForRun(run.id, today)

  // The ages are derived from the buy dates and today (ageState), so planning a run again cannot age it twice.
  const listed = await todays()
  if (listed.length > 0) return listed.every(voidedForSplit) ? sendOverVoided(deps, run) : skipPlanned(deps, run)

  const checked = await fetchCheckedClose(deps, run, today)
  if (!checked) return 'failed'

  // The check → load → advance → write span must not interleave with a booking,
  // a recalc or a second pipeline on this run, or its write would be overwritten
  // by the stale aged state (or age the run twice). Nothing inside calls another
  // locked function (the lock is not reentrant).
  // The run is read again first inside the lock: its pool, gaps and cut-loss may have been edited, and it may have been paused or closed, while
  // the lock was waited for (or during the close fetch). It is sized from that row; a run no longer active is not planned, so a closed run is
  // never given orders nothing can cancel. A split is asked for here too: the close fetch may have recorded one, and a pause may have failed.
  let current = run
  const planned = await withRunLock(run.id, async () => {
    const fresh = await deps.repos.runRepo.get(run.id)
    if (fresh === null || fresh.status !== 'active') return 'not-active' as const
    current = fresh
    const ref = { ...fresh, strategy: 'mr' as const }
    if ((await stopForFills(deps.repos, ref, today)).stop === 'deleted-fills') return 'deleted-fills' as const
    const rows = await todays()
    if (rows.length > 0) return rows.every(voidedForSplit) ? 'voided' as const : null
    const read = await openSplitFor(deps.repos, ref, today)
    if (read.open !== null) return { split: read.open }
    return computeAndSave(deps, current, today, closeThrough(checked, read, today).close)
  })
  if (planned === 'not-active') {
    console.log('morning run skipped, no longer active:', { runId: run.id, ticker: run.ticker })
    return 'skipped'
  }
  if (planned === null) return skipPlanned(deps, run)
  if (planned === 'voided') return sendOverVoided(deps, run)
  if (planned === 'deleted-fills') {
    await sayNoOrders(deps, run, { kind: 'none', why: planned })
    return 'completed'
  }
  if ('split' in planned) return splitStopped(deps, run, planned.split)

  await sendDigest(deps, current, today, planned, checked.closeDate)
  return 'completed'
}

export async function runReminder(deps: DayDeps): Promise<{ failed: number }> {
  const today = deps.today()
  const info = dayInfo(today)
  if (!info.open) return { failed: 0 }
  const { failed } = await notifyDay(deps, null, renderReminder(langOf(deps.digestLang)), 'reminder')
  return { failed }
}

/** Sends `december-nudge-missing` naming next year when the calendar table lacks it; answers `covered` (that year) and sends nothing when it has it. */
export async function runDecemberNudge(deps: DayDeps): Promise<{ failed: number; covered: string | null }> {
  const next = String(Number(deps.today().slice(0, 4)) + 1)
  if (isCoveredYear(next)) return { failed: 0, covered: next }
  const { failed } = await notifyDay(deps, null, t('december-nudge-missing', langOf(deps.digestLang), { year: next }), 'december-nudge')
  return { failed, covered: null }
}
