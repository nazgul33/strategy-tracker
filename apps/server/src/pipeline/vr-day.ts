import type { ISODate } from '@st/calendar'
import {
  VR_CYCLE_DAYS, addDays, buyBudgetCents, buyInstructionShares, buyLot, cycleDue, evalCents, nextScheduledStart, nextV, sellLot, vrBand, vrBooks,
  type VrBooks,
} from '@st/strategies/value-rebalancing'
import { langOf, t } from '@st/telegram/i18n'
import type { Lang } from '@st/telegram/i18n'
import { renderVrBuyInstruction, renderVrCycle, type VrCycleView } from '@st/telegram/vr'
import { withRunLock } from '../domain/run-lock'
import type { DayRepoSurface } from '../domain/repo-types'
import type { SplitRunRef } from '../domain/run-split-answer'
import { loadSplitHold, type HeldSplit } from '../domain/run-split-hold'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import type { NewVrCashMove, NewVrCycle, VrCycleRow, VrFillRow, VrRunRow } from '../domain/vr/repo-types'
import { cycleThroughAnswers, vrSplitsOf } from '../domain/vr/split-read'
import { ladderOf, toEngineFill } from '../domain/vr/view'
import { fetchClose, type CheckedClose } from './close'
import type { DayDeps } from './day'
import { notifyDay } from './notify'
import { closeThrough, holdStep, holdStepOfPaused, sendHeldLine } from './split-hold-step'
import { scheduleOf, sendVrNoticeOnce, storedScheduleOf } from './vr-day-notices'
import { holdCauses, isHeld, waitForReads } from './vr-day-wait'

// `close`: the checked close in the terms of the run's books, read through its answered splits (C9). `schedule`: how the cycle's schedule
// differs from the plain 14-day step, for its message. A 'vr-cycle' decision is a cycle opened now or the message of the latest cycle sent
// again because no `vr-cycle` day notice records it.
export type Decision =
  | { kind: 'vr-buy'; targetCents: number; close: CheckedClose }
  | { kind: 'vr-cycle'; cycle: VrCycleRow; books: VrBooks; fills: VrFillRow[]; answers: RunSplitAnswerRow[]; close: CheckedClose; schedule: VrCycleView['schedule'] }
// Something is due this morning but there is no usable close to act on.
const NEEDS_CLOSE = 'needs-close'
// Something is due, but screenshot fills wait for a decision, so the books are not final. `waiting` counts the fills; `question` is an
// open Telegram screenshot that names no run, `queued` one pinned to this run (see `holdCauses`). A cycle step that is due carries the day it
// was due and the day the 28-day re-anchor rule restarts the schedule (`nextScheduledStart`); both are null when no step is due.
type Held = { kind: 'vr-held'; waiting: number; question: boolean; queued: boolean; dueOn: ISODate | null; reanchorOn: ISODate | null }
// A split of the ticker holds the run until the owner answers: no cycle, no instruction, no close read.
type SplitHeld = { kind: 'vr-split-held'; hold: HeldSplit }
type Outcome = Decision | Held | SplitHeld | typeof NEEDS_CLOSE | null

const refOf = (run: VrRunRow): SplitRunRef => ({ id: run.id, strategy: 'vr', ticker: run.ticker, status: run.status, createdAt: run.createdAt })

/**
 * Walks the active and paused VR runs in ascending id; one run never takes the others down, and neither does a failing list. A paused run is
 * only asked its split question (or answered by itself); an active run is held, answered or stepped as `processVrRun` says.
 */
export async function processVrRuns(deps: DayDeps, today: ISODate): Promise<{ completed: number; failed: number }> {
  let runs: VrRunRow[]
  try {
    runs = (await deps.repos.vrRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')
  } catch (e) {
    console.error('morning VR run list failed:', String(e))
    await notifyDay(deps, null, t('vr-warn-list-error', langOf(deps.digestLang)), 'vr-list-error')
    return { completed: 0, failed: 1 }
  }
  // A claimed screenshot with no read behind it holds every run as "queued" and is never asked about: open again, it is a question the walk sees and the reminder asks.
  await requeueStrandedClaims(deps)
  // A pinned front row (re-opened or never claimed) is claimed and its read queued, so the wait below sees it in flight.
  await takeInPinnedFronts(deps)
  await waitForReads(deps, runs, today)
  let completed = 0
  let failed = 0
  const seen: Seen = { parked: false }
  for (const run of runs) {
    if (run.status === 'paused') {
      await holdStepOfPaused(deps, refOf(run), today)
      continue
    }
    if ((await processVrRun(deps, run, today, seen)) === 'completed') completed++
    else failed++
  }
  // Once, after the runs: a run held by a parked question tells the owner the question is still open.
  if (seen.parked && deps.remindParked) {
    try {
      await deps.remindParked()
    } catch (e) {
      console.error('morning VR run: reminding about a parked question failed:', String(e))
    }
  }
  return { completed, failed }
}

async function requeueStrandedClaims(deps: DayDeps): Promise<void> {
  if (!deps.requeueStranded) return
  try {
    await deps.requeueStranded()
  } catch (e) {
    console.error('morning VR run: re-queueing the stranded screenshots failed:', String(e))
  }
}

async function takeInPinnedFronts(deps: DayDeps): Promise<void> {
  if (!deps.takeInPinned) return
  try {
    await deps.takeInPinned()
  } catch (e) {
    console.error('morning VR run: taking in the pinned screenshots failed:', String(e))
  }
}

/** What the walk learned that the end of the morning needs: some run was held by a question that is still parked. */
type Seen = { parked: boolean }

export async function processVrRun(deps: DayDeps, listed: VrRunRow, today: ISODate, seen?: Seen): Promise<'completed' | 'failed'> {
  try {
    // A held run is asked and says so before anything reads its close; a run with no shares is answered by itself and goes on.
    const first = await holdStep(deps, refOf(listed), today)
    if (first.hold !== null) {
      await sendHeldLine(deps, refOf(listed), first.hold, 'vr-split-held', today)
      return 'completed'
    }
    const fetched = await fetchClose(deps, listed.ticker, today)
    // Reads and writes only, inside the lock; sends happen outside it (the lock is not reentrant).
    // The run is read again here: a pause or a settings change since the list is honoured.
    const step = await withRunLock(listed.id, async () => {
      const run = await deps.repos.vrRunRepo.get(listed.id)
      if (!run || run.status !== 'active') return null
      return { run, outcome: await decide(deps.repos, run, today, fetched, (deps.now ?? (() => new Date()))()) }
    })
    if (!step) return 'completed'
    const { run, outcome } = step
    if (outcome !== null && typeof outcome === 'object' && outcome.kind === 'vr-split-held') {
      await sendHeldLine(deps, refOf(run), outcome.hold, 'vr-split-held', today)
      return 'completed'
    }
    if (outcome !== null && typeof outcome === 'object' && outcome.kind === 'vr-held') {
      if (seen && outcome.question) seen.parked = true
      await sendVrNoticeOnce(deps, run.id, today, 'vr-held', heldText(outcome, run, langOf(deps.digestLang)))
      return 'completed'
    }
    if (outcome === NEEDS_CLOSE) {
      await notifyDay(deps, run.id, t('vr-warn-data-error', langOf(deps.digestLang), { id: run.id, ticker: run.ticker }), 'data-error')
      return 'failed'
    }
    if (!fetched) console.log('morning VR run: close missing or stale, nothing due:', { runId: run.id, ticker: run.ticker })
    // The buy instruction is sent again on every run of the pipeline that day, as MR re-notifies a planned run. A cycle's message is sent
    // until a copy of it is recorded.
    if (outcome?.kind === 'vr-cycle') await sendVrNoticeOnce(deps, run.id, outcome.cycle.startDate, 'vr-cycle', renderVrCycleMessage(outcome, run, langOf(deps.digestLang)))
    else if (outcome) await notifyDay(deps, run.id, renderVrCycleMessage(outcome, run, langOf(deps.digestLang)), outcome.kind)
    return 'completed'
  } catch (e) {
    console.error('morning VR run failed:', { runId: listed.id, ticker: listed.ticker }, String(e))
    await notifyDay(deps, listed.id, t('vr-warn-run-error', langOf(deps.digestLang), { id: listed.id, ticker: listed.ticker }), 'run-error')
    return 'failed'
  }
}

function heldText(held: Held, run: VrRunRow, lang: Lang): string {
  const base = held.waiting > 0
    ? t('vr-cycle-held', lang, { name: run.name, ticker: run.ticker, n: held.waiting })
    : t(held.question ? 'vr-cycle-held-question' : 'vr-cycle-held-queued', lang, { name: run.name, ticker: run.ticker })
  // A hold of a due step names the due day and the re-anchor day, from the due day on.
  if (held.dueOn === null || held.reanchorOn === null) return base
  return base + '\n' + t('vr-cycle-held-overdue', lang, { due: held.dueOn, reanchor: held.reanchorOn })
}

async function decide(repos: DayRepoSurface, run: VrRunRow, today: ISODate, checked: CheckedClose | null, now: Date): Promise<Outcome> {
  // Read again under the lock: a split recorded since the first check (by the close fetch itself) holds the run before the books or the close are used.
  const split = await loadSplitHold(repos, refOf(run), today)
  if (split.hold !== null) return { kind: 'vr-split-held', hold: split.hold }
  const fetched = checked === null ? null : closeThrough(checked, split, today)
  const fills = await repos.vrFillRepo.listForRun(run.id)
  const moves = await repos.vrCashRepo.listForRun(run.id)
  const latest = await repos.vrCycleRepo.latest(run.id)
  const answers = await repos.runSplitRepo.listForRun(run.id)
  const books = vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers))
  const openFillId = fills.reduce((max, f) => Math.max(max, f.id), 0)
  // A Telegram screenshot still waiting for its strategy may turn into fills dated before this cycle's start, so it holds every VR run; one
  // pinned to this run holds it too, and one pinned to another run does not.
  const causes = await holdCauses(repos, run, now)
  const held: Held | null = isHeld(causes) ? { kind: 'vr-held', ...causes, dueOn: null, reanchorOn: null } : null

  const open = async (
    cycle: NewVrCycle, deposit: Omit<NewVrCashMove, 'cycleId'> | null, close: CheckedClose, previous: VrCycleRow | null,
  ): Promise<Decision> => {
    const row = await repos.vrCycleRepo.open(cycle, deposit)
    return { kind: 'vr-cycle', cycle: row, books, fills, answers, close, schedule: scheduleOf(row, previous) }
  }

  // Waiting fills hold every step that acts on the books, before the close is looked at.
  if (!latest) {
    if (held) return held
    if (!fetched) return NEEDS_CLOSE
    if (books.shares <= 0) return { kind: 'vr-buy', targetCents: run.initialVCents, close: fetched }
    const band = vrBand(run.initialVCents, run.bandPpm)
    // Cycle 1 books no deposit, whatever the settings say.
    return open({
      runId: run.id, seq: 1, scheduledStart: today, startDate: today,
      vCents: run.initialVCents, bandMinCents: band.minCents, bandMaxCents: band.maxCents,
      openShares: books.shares, openPoolCents: books.poolCents,
      buyBudgetCents: buyBudgetCents(books.poolCents, run.spendLimitPpm), buyLot: buyLot(books.shares), sellLot: sellLot(books.shares),
      prevClose: null, evalCents: null, poolBeforeCents: null, g: run.g, formula: run.formula, depositCents: 0, vKept: false, openFillId,
    }, null, fetched, null)
  }

  const due = cycleDue(latest.scheduledStart, today)
  // A cycle whose message no day notice records (a crash or a failed insert after it opened) is sent again; its books are read, not changed.
  if (!due && !(await repos.vrDayNoticeRepo.has(run.id, latest.startDate, 'vr-cycle'))) {
    if (!fetched) return null
    return { kind: 'vr-cycle', cycle: latest, books, fills, answers, close: fetched, schedule: await storedScheduleOf(repos, latest) }
  }
  if (latest.startDate >= today) return null
  if (!due && books.shares > 0) return null
  if (held) return due ? { ...held, dueOn: addDays(latest.scheduledStart, VR_CYCLE_DAYS), reanchorOn: addDays(latest.scheduledStart, 2 * VR_CYCLE_DAYS) } : held
  if (!fetched) return NEEDS_CLOSE
  if (!due) return { kind: 'vr-buy', targetCents: latest.vCents, close: fetched }

  const close = fetched.close
  const evalNow = evalCents(books.shares, close)
  const deposit = run.cycleDepositCents
  const { vCents, kept } = nextV({ vCents: latest.vCents, poolCents: books.poolCents, evalCents: evalNow, settings: run })
  const pool = books.poolCents + deposit
  const band = vrBand(vCents, run.bandPpm)
  return open({
    runId: run.id, seq: latest.seq + 1, scheduledStart: nextScheduledStart(latest.scheduledStart, today), startDate: today,
    vCents, bandMinCents: band.minCents, bandMaxCents: band.maxCents,
    openShares: books.shares, openPoolCents: pool, buyBudgetCents: buyBudgetCents(pool, run.spendLimitPpm),
    buyLot: buyLot(books.shares), sellLot: sellLot(books.shares),
    prevClose: close, evalCents: evalNow, poolBeforeCents: books.poolCents, g: run.g, formula: run.formula, depositCents: deposit, vKept: kept, openFillId,
  }, deposit === 0 ? null : { runId: run.id, kind: deposit > 0 ? 'deposit' : 'withdraw', amountCents: deposit, movedOn: today, note: null }, fetched, latest)
}

/**
 * The message of a decision: the buy instruction, or the cycle's (the cycle row read through the answers created after it, its ladder from the
 * stored row and the answers). The close is the decision's, in the terms of the books. The morning sends it for a cycle it opened and the
 * re-send after a split answer for the current one.
 */
export function renderVrCycleMessage(d: Decision, run: VrRunRow, lang: Lang) {
  const fetched = d.close
  if (d.kind === 'vr-buy') {
    return renderVrBuyInstruction({
      runId: run.id, name: run.name, ticker: run.ticker, shares: buyInstructionShares(d.targetCents, fetched.close),
      targetCents: d.targetCents, lastClose: fetched.close, lastCloseDate: fetched.closeDate,
    }, lang)
  }
  const c = cycleThroughAnswers(d.cycle, d.answers)
  // A cycle opened with shares but a run that holds none now has no ladder to show: the instruction stands in.
  const holds = c.openShares > 0 && d.books.shares > 0
  const ladder = holds ? ladderOf(d.cycle, d.books.shares, d.fills, d.answers) : { buy: [], sell: [] }
  const chunks = renderVrCycle({
    runId: run.id, name: run.name, ticker: run.ticker, seq: c.seq, startDate: c.startDate, endDate: addDays(c.scheduledStart, VR_CYCLE_DAYS - 1),
    lastClose: fetched.close, lastCloseDate: fetched.closeDate,
    vCents: c.vCents, bandMinCents: c.bandMinCents, bandMaxCents: c.bandMaxCents, shares: c.openShares, poolCents: c.openPoolCents, budgetCents: c.buyBudgetCents,
    depositCents: c.depositCents, vKept: c.vKept, schedule: d.schedule, buy: ladder.buy, sell: ladder.sell,
    instruction: holds ? null : { shares: buyInstructionShares(c.vCents, fetched.close), targetCents: c.vCents },
  }, lang)
  return { record: chunks.join('\n'), send: chunks }
}
