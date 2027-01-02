import type { ISODate } from '@st/calendar'
import {
  VR_CYCLE_DAYS, addDays, buyBudgetCents, buyLot, cycleDue, evalCents, nextScheduledStart, nextV, sellLot, vrBand, vrBooks, type VrBooks,
} from '@st/strategies/value-rebalancing'
import { t } from '@st/telegram/i18n'
import type { Lang } from '@st/telegram/i18n'
import type { VrCycleView } from '@st/telegram/vr'
import { todayEt } from '../domain/ny-time'
import type { DayRepoSurface } from '../domain/repo-types'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import { near } from '../domain/split-calendar'
import { openSplitFor } from '../domain/split-open'
import { stopForFills } from '../domain/today-fills'
import type { NewVrCashMove, NewVrCycle, VrCycleRow, VrFillRow, VrRunRow } from '../domain/vr/repo-types'
import { vrPauseRun, vrSplitsOf } from '../domain/vr/split-read'
import { toEngineFill } from '../domain/vr/view'
import type { CheckedClose } from './close'
import { closeThrough } from './split-hold-step'
import { scheduleOf, storedScheduleOf } from './vr-day-notices'
import { holdCauses, isHeld } from './vr-day-wait'

// `close`: the checked close in the terms of the run's books, read through its answered splits (C9). `schedule`: how the cycle's schedule
// differs from the plain 14-day step, for its message. A 'vr-cycle' decision is a cycle opened now or the message of the latest cycle sent
// again.
export type Decision =
  | { kind: 'vr-buy'; targetCents: number; close: CheckedClose }
  | { kind: 'vr-cycle'; cycle: VrCycleRow; books: VrBooks; fills: VrFillRow[]; answers: RunSplitAnswerRow[]; close: CheckedClose; schedule: VrCycleView['schedule'] }
// Something is due this morning but there is no usable close to act on.
export const NEEDS_CLOSE = 'needs-close'
// Something is due, but screenshot fills wait for a decision, so the books are not final. `waiting` counts the fills; `question` is an
// open Telegram screenshot that names no run, `queued` one pinned to this run (see `holdCauses`). A cycle step that is due carries the day it
// was due and the day the 28-day re-anchor rule restarts the schedule (`nextScheduledStart`); both are null when no step is due.
export type Held = { kind: 'vr-held'; waiting: number; question: boolean; queued: boolean; dueOn: ISODate | null; reanchorOn: ISODate | null }
// He deleted fills today to answer a split: the books miss them until he books them again, so no step is taken on them today.
export const DELETED_FILLS = 'deleted-fills'
export type Outcome = Decision | Held | typeof NEEDS_CLOSE | typeof DELETED_FILLS | null

export function heldText(held: Held, run: VrRunRow, lang: Lang): string {
  const base = held.waiting > 0
    ? t('vr-cycle-held', lang, { name: run.name, ticker: run.ticker, n: held.waiting })
    : t(held.question ? 'vr-cycle-held-question' : 'vr-cycle-held-queued', lang, { name: run.name, ticker: run.ticker })
  // A hold of a due step names the due day and the re-anchor day, from the due day on.
  if (held.dueOn === null || held.reanchorOn === null) return base
  return base + '\n' + t('vr-cycle-held-overdue', lang, { due: held.dueOn, reanchor: held.reanchorOn })
}

/**
 * The split event of the run closed last today, null with none. `answer` is the answer that closed it, undefined when no answer did: the
 * orders at the broker are from before an answer with figures, and after "no split" they stand.
 */
export async function splitClosedToday(repos: DayRepoSurface, runId: number, today: ISODate): Promise<{ answer: RunSplitAnswerRow | undefined } | null> {
  const closed = (await repos.splitEventRepo.listForRun(runId))
    .filter((e) => e.closedAt !== null && todayEt(new Date(e.closedAt * 1000)) === today)
    .sort((a, b) => a.closedAt! - b.closedAt!).at(-1)
  if (!closed) return null
  if (closed.closedBy !== 'answered') return { answer: undefined }
  return { answer: (await repos.runSplitRepo.listForRun(runId)).find((a) => near(a.effectiveOn, closed.effectiveOn)) }
}

export async function decide(repos: DayRepoSurface, run: VrRunRow, today: ISODate, checked: CheckedClose | null, now: Date): Promise<Outcome> {
  // Asked under the lock, after the close fetch: an open split stops the step, also when its pause could not be written.
  const split = await openSplitFor(repos, vrPauseRun(run), today)
  if (split.open !== null) return null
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

  const stepNow = !latest || cycleDue(latest.scheduledStart, today) || books.shares <= 0
  if (stepNow) {
    const { stop } = await stopForFills(repos, vrPauseRun(run), today)
    if (stop === 'deleted-fills') return DELETED_FILLS
    // On the day of a split stop a fill keeps the step back for a second run of the morning too, as the reply to him said; a hold by waiting
    // screenshot fills says so itself. After "no split" his orders stand and nothing is kept back.
    if (stop === 'fill' && held === null) {
      const closed = await splitClosedToday(repos, run.id, today)
      if (closed !== null && closed.answer?.kind !== 'none') return null
    }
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
