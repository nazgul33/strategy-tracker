import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { withRunLock } from '../run-lock'
import { assumption } from './assumed'
import { assumedForPlan } from './assumed-views'
import { ensureCycle } from './cycles'
import { logRow } from './day-log'
import { expectedSplitFor } from './expected-split'
import type { IbLoadRepos } from './load'
import type { IbHoldEvidence, IbHoldRow, IbRunRow } from './repo-types'
import { assumedSplitViews } from './split-views'
import { planView } from './view'

/** The newest open `split-suspected` hold, null for none. */
export function openSplitHold(holds: readonly IbHoldRow[]): IbHoldRow | null {
  return holds.filter((h) => h.toDate === null && h.reason === 'split-suspected').at(-1) ?? null
}

/** The day a split would take effect for the hold: its own day for `premarket`, else the previous trading day of the hold's first day. */
export function holdSplitOn(hold: Pick<IbHoldRow, 'fromDate' | 'splitTrigger'>): ISODate {
  return hold.splitTrigger === 'premarket' ? hold.fromDate : prevTradingDay(hold.fromDate)
}

/**
 * An answer dated `day` covers the hold: `day >= fromDate` for `premarket`, `day >= prevTradingDay(fromDate)` for `closes`, `missing` and a hold
 * with no trigger (the rule `splitSuspected` uses to stop asking: a correction dated the day before the hold or later).
 */
export function coversHold(hold: Pick<IbHoldRow, 'fromDate' | 'splitTrigger'>, day: ISODate): boolean {
  return day >= holdSplitOn(hold)
}

/** One `paused` row for the run's plan of `today`; call inside the run lock. */
export async function logPaused(repos: IbLoadRepos, run: IbRunRow, today: ISODate): Promise<void> {
  const { parts, cycle, morning, waiting } = await ensureCycle(run, repos, today)
  const assumed = assumedForPlan(assumption(parts, cycle), today)
  const expectedSplit = await expectedSplitFor(parts, repos, today)
  const plan = planView({ run, cycle, morning, storedRef: null, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle), ...assumed, expectedSplit })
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
