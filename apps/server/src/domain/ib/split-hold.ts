import type { ISODate } from '@st/core'
import { withRunLock } from '../run-lock'
import { assumption } from './assumed'
import { assumedForPlan } from './assumed-views'
import { ensureCycle } from './cycles'
import { logRow } from './day-log'
import { expectedSplitFor } from './expected-split'
import type { IbLoadRepos } from './load'
import type { IbHoldEvidence, IbRunRow } from './repo-types'
import { assumedSplitViews, splitMismatchViews } from './split-views'
import { planView } from './view'

/** One `paused` row for the run's plan of `today`; call inside the run lock. */
export async function logPaused(repos: IbLoadRepos, run: IbRunRow, today: ISODate): Promise<void> {
  const { parts, cycle, morning, waiting } = await ensureCycle(run, repos, today)
  const assumed = assumedForPlan(assumption(parts, cycle), today)
  const expectedSplit = await expectedSplitFor(parts, repos, today)
  const plan = planView({
    run, cycle, morning, storedRef: null, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle), ...assumed, expectedSplit,
    splitBlock: null, splitMismatches: splitMismatchViews(parts, cycle),
  })
  await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
}

/** Pauses the run for a suspected split: status, an open hold from today with the evidence, a paused log row. Null when the run is not active any more. */
export function pauseForSplit(repos: IbLoadRepos, id: number, today: ISODate, evidence: IbHoldEvidence): Promise<IbRunRow | null> {
  return withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'active') return null
    await repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
    await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: null, reason: 'split-suspected', ...evidence })
    await logPaused(repos, { ...run, status: 'paused', holdReason: 'split-suspected' }, today)
    return run
  })
}
