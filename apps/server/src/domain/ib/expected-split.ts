import type { ISODate } from '@st/core'
import type { PriceSplitRow, SplitCalendarRow } from '../repo-types'
import { answeredBy, isOpen, near } from '../split-calendar'
import type { IbParts, IbLoadRepos } from './load'
import type { IbCorrectionRow, IbRunRow } from './repo-types'

/** The split calendar's entry that blocks a run: its day and ratio, as the calendar lists them (`null` parts: the ratio could not be read). */
export interface IbExpectedSplit { entryId: number; effectiveOn: ISODate; numerator: number | null; denominator: number | null; ratioText: string }

const byDay = (a: SplitCalendarRow, b: SplitCalendarRow): number => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : a.id - b.id)

/**
 * The oldest calendar entry that blocks the run on `day`: open, dated on or before `day` and on or after `start` (the run's first day),
 * not answered by a split row of either source, not covered by a `split` or `manual` correction of the run dated on or after the entry's
 * day, and not denied by a `none` correction dated near it. An entry whose ratio could not be read blocks too. Null when none does. There
 * is no time limit.
 */
export function expectedSplitOf(i: {
  run: IbRunRow; start: ISODate; entries: readonly SplitCalendarRow[]; splits: readonly PriceSplitRow[]; corrections: readonly IbCorrectionRow[]; day: ISODate
}): IbExpectedSplit | null {
  const own = i.corrections.filter((c) => c.runId === i.run.id)
  const answers = (e: SplitCalendarRow) => own.some((c) =>
    c.kind === 'none' ? near(c.effectiveOn, e.effectiveOn) : (c.kind === 'split' || c.kind === 'manual') && c.effectiveOn >= e.effectiveOn)
  const entry = [...i.entries].sort(byDay).find((e) =>
    isOpen(e) && e.effectiveOn <= i.day && e.effectiveOn >= i.start && answeredBy(e, i.splits) === null && !answers(e))
  return entry === undefined
    ? null
    : { entryId: entry.id, effectiveOn: entry.effectiveOn, numerator: entry.numerator, denominator: entry.denominator, ratioText: entry.ratioText }
}

/** What the plan of `day` reads, from the parts already loaded and a fresh read of the ticker's calendar entries. Call inside the run lock. */
export async function expectedSplitFor(
  parts: Pick<IbParts, 'run' | 'cycles' | 'priceSplits' | 'corrections'>, repos: Pick<IbLoadRepos, 'splitCalendarRepo'>, day: ISODate,
): Promise<IbExpectedSplit | null> {
  const start = parts.cycles[0]?.startDate
  if (start === undefined) return null
  const entries = await repos.splitCalendarRepo.listForTicker(parts.run.ticker)
  return expectedSplitOf({ run: parts.run, start, entries, splits: parts.priceSplits, corrections: parts.corrections, day })
}

/** `expectedSplitFor` for a caller that has no parts: reads the run's cycles and corrections and the ticker's splits and entries afresh. */
export async function expectedSplitNow(
  run: IbRunRow, repos: Pick<IbLoadRepos, 'ibCycleRepo' | 'ibCorrectionRepo' | 'priceSplitRepo' | 'splitCalendarRepo'>, day: ISODate,
): Promise<IbExpectedSplit | null> {
  const [cycles, corrections, priceSplits] = await Promise.all([
    repos.ibCycleRepo.listForRun(run.id), repos.ibCorrectionRepo.listForRun(run.id), repos.priceSplitRepo.listForTicker(run.ticker),
  ])
  return expectedSplitFor({ run, cycles, priceSplits, corrections }, repos, day)
}
