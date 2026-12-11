import type { ISODate } from '@st/core'
import { loadSplitHold, type SplitHoldRepos, type SplitHoldRun } from './run-split-hold'

/** The split a run list row names while the run is held for it (no ratio when the listed one could not be read). */
export interface SplitHoldBadge { effectiveOn: ISODate; numerator: number | null; denominator: number | null }

/** The badge of the run, or null when it is not held (reads its hold afresh, as the run's own page does). */
export async function splitHoldBadge(repos: SplitHoldRepos, run: SplitHoldRun, today: ISODate): Promise<SplitHoldBadge | null> {
  const { hold } = await loadSplitHold(repos, run, today)
  return hold === null ? null : { effectiveOn: hold.effectiveOn, numerator: hold.numerator, denominator: hold.denominator }
}

/** The rows with their `splitHold` badge; a closed run is not read. */
export async function withSplitHold<R extends SplitHoldRun>(
  repos: SplitHoldRepos, rows: readonly R[], today: ISODate,
): Promise<(R & { splitHold: SplitHoldBadge | null })[]> {
  return Promise.all(rows.map(async (row) => ({ ...row, splitHold: row.status === 'closed' ? null : await splitHoldBadge(repos, row, today) })))
}
