import { isTradingDay, nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { PriceSplitRepo, PriceSplitRow, SplitCalendarRepo, SplitCalendarRow } from './repo-types'
import type { RunSplitAnswerRow, RunSplitRepo } from './run-split-types'
import { SPLIT_HOLD_FROM } from './run-split-types'
import { answeredBy, isOpen, near } from './split-calendar'
import { createdOnNy } from './ny-time'

/**
 * A split that applies to a run: its trading day, ratio (after : before; null on both for a calendar entry whose ratio could not be read),
 * whether the provider recorded it and which source it came from.
 */
export interface HeldSplit { effectiveOn: ISODate; numerator: number | null; denominator: number | null; recorded: boolean; source: 'provider' | 'owner' | 'calendar' | 'pending' | 'prices' }
export interface SplitHoldRun { id: number; ticker: string; status: 'active' | 'paused' | 'closed'; createdAt: string }

/** The day itself, or the next trading day when it is not one. */
export const tradingDayOf = (day: ISODate): ISODate => (isTradingDay(day) ? day : nextTradingDay(day))

const isPart = (v: number | null): v is number => v !== null && Number.isSafeInteger(v) && v >= 1

/** A split of `day` reaches a run with this creation time: not before `from`, and only after the run's creation day. */
export function splitReaches(day: ISODate, from: ISODate, createdAt: string): boolean {
  const created = createdOnNy(createdAt)
  return day >= from && (created === null || created < day)
}

/**
 * The splits that apply to the run on `today`, oldest first: a closed run, no `holdFrom`, a split before `holdFrom` and a split on or
 * before the run's creation day apply nothing. A split row of either source counts; a calendar entry counts when open, dated on or before
 * today and not answered by a row (so a row and an entry near each other are one split, the row's); an entry whose ratio cannot be read
 * counts too and carries no ratio.
 */
export function applyingSplits(i: {
  run: SplitHoldRun; holdFrom: ISODate | null; today: ISODate; entries: readonly SplitCalendarRow[]; splits: readonly PriceSplitRow[]
}): HeldSplit[] {
  if (i.run.status === 'closed' || i.holdFrom === null) return []
  const found: HeldSplit[] = []
  for (const r of i.splits) {
    if (tradingDayOf(r.effectiveOn) > i.today) continue
    found.push({ effectiveOn: tradingDayOf(r.effectiveOn), numerator: r.numerator, denominator: r.denominator, recorded: r.source === 'provider', source: r.source })
  }
  for (const e of i.entries) {
    if (!isOpen(e) || tradingDayOf(e.effectiveOn) > i.today || answeredBy(e, i.splits) !== null) continue
    const readable = isPart(e.numerator) && isPart(e.denominator)
    found.push({
      effectiveOn: tradingDayOf(e.effectiveOn), numerator: readable ? e.numerator : null, denominator: readable ? e.denominator : null, recorded: false, source: 'calendar',
    })
  }
  return found
    .filter((s) => splitReaches(s.effectiveOn, i.holdFrom!, i.run.createdAt))
    .sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
}

/** The run's answer that covers the split: dated within three trading days of it, whatever its ratio. */
export function answerFor(split: Pick<HeldSplit, 'effectiveOn'>, answers: readonly RunSplitAnswerRow[]): RunSplitAnswerRow | null {
  return answers.find((a) => near(a.effectiveOn, split.effectiveOn)) ?? null
}

/** The oldest applying split the run has no answer for; null when none. */
export function splitHoldOf(i: Parameters<typeof applyingSplits>[0] & { answers: readonly RunSplitAnswerRow[] }): HeldSplit | null {
  return applyingSplits(i).find((s) => answerFor(s, i.answers) === null) ?? null
}

export interface SplitHoldRepos {
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>
  settingsRepo: { getAll(): Promise<Record<string, string>> }
  runSplitRepo: Pick<RunSplitRepo, 'listForRun'>
}

/** Reads what the rule needs afresh (the run's answers too, unless the caller passes the ones it just read) and answers the hold with the answers and splits it used. */
export async function loadSplitHold(
  repos: SplitHoldRepos, run: SplitHoldRun, today: ISODate, answersRead?: RunSplitAnswerRow[],
): Promise<{ hold: HeldSplit | null; answers: RunSplitAnswerRow[]; splits: PriceSplitRow[] }> {
  const [splits, entries, settings, answers] = await Promise.all([
    repos.priceSplitRepo.listForTicker(run.ticker), repos.splitCalendarRepo.listForTicker(run.ticker),
    repos.settingsRepo.getAll(), answersRead ?? repos.runSplitRepo.listForRun(run.id),
  ])
  const stored = settings[SPLIT_HOLD_FROM]
  const holdFrom = stored === undefined || stored === '' ? null : (stored as ISODate)
  return { hold: splitHoldOf({ run, holdFrom, today, entries, splits, answers }), answers, splits }
}
