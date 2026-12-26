import { DomainError, type ISODate } from '@st/core'
import { loadSplitHold, type HeldSplit, type SplitHoldRepos, type SplitHoldRun } from './run-split-hold'
import type { RunRepo } from './repo-types'
import type { RunSplitAnswerRow } from './run-split-types'
import { requireMrRun } from './mr/require-run'

/**
 * The split gate of a write that touches fills dated `dates`, from what the hold rule and the answers say. Throws
 * `DomainError('split-held')` when the run is held and a date is on or after the hold's day (skipped with `held: false`, for a delete, which
 * is how the owner clears the fills an answer waits on), and `DomainError('split-answered')` when an answer that is not `none` has a day
 * after a date: the shares of such a fill are in the old terms and the answer's balance is set from them (C3).
 */
export function splitGateCheck(
  hold: HeldSplit | null, answers: readonly RunSplitAnswerRow[], dates: readonly ISODate[], opts: { held?: boolean } = {},
): void {
  if (hold !== null && opts.held !== false && dates.some((d) => d >= hold.effectiveOn)) {
    throw new DomainError('split-held', `the run is held for the split of ${hold.effectiveOn}`)
  }
  const answered = answers.find((a) => a.kind !== 'none' && dates.some((d) => d < a.effectiveOn))
  if (answered) throw new DomainError('split-answered', `the split of ${answered.effectiveOn} was answered`)
}

/**
 * The gate for a mean reversion run: loads the run, its hold and its answers afresh and checks `dates`. The run is read by id although the
 * callers (booking, edit, delete) read it already and pass the id: one cheap extra read, of the same row under the same run lock, for a
 * gate that takes nothing but ids.
 */
export async function mrSplitGate(
  repos: SplitHoldRepos & { runRepo: Pick<RunRepo, 'get'> }, runId: number, dates: readonly ISODate[], today: ISODate, opts: { held?: boolean } = {},
): Promise<void> {
  const run = await requireMrRun(repos, runId)
  const { hold, answers } = await loadSplitHold(repos, run, today)
  splitGateCheck(hold, answers, dates, opts)
}

/** The gate for a Value Rebalancing run, which the caller has read: the hold and the answers are loaded afresh and `dates` checked; answers the run's answers, for the books the write is checked against. */
export async function vrSplitGate(
  repos: SplitHoldRepos, run: SplitHoldRun, dates: readonly ISODate[], today: ISODate, opts: { held?: boolean } = {},
): Promise<RunSplitAnswerRow[]> {
  const { hold, answers } = await loadSplitHold(repos, run, today)
  splitGateCheck(hold, answers, dates, opts)
  return answers
}
