import { DomainError, type ISODate } from '@st/core'
import type { PriceSplitRepo } from '../repo-types'
import { endsCycleAfter, horizonOf } from './cycle-end'
import { checkBooked } from './entry'
import { loadIbParts, type IbLoadRepos, type IbParts } from './load'
import { orderDay, type NyNow } from './order-day'
import type { IbCorrectionRepo, IbRunRepo, IbRunRow } from './repo-types'
import { explainsHold, openSplitHold } from './split-hold-rule'

export interface IbSplitDeps { repos: IbLoadRepos & { priceSplitRepo: PriceSplitRepo; ibRunRepo: IbRunRepo; ibCorrectionRepo: IbCorrectionRepo }; now: NyNow }

const isLive = (parts: IbParts): boolean => parts.run.status === 'active' || parts.run.status === 'paused'

/** The parts of the live runs (active, paused) of `runs`, as of the order day `target`. Call inside their locks (`withTickerLocks`). */
export const liveParts = (runs: readonly IbRunRow[], repos: IbSplitDeps['repos'], target: ISODate): Promise<IbParts[]> =>
  Promise.all(runs.filter((r) => r.status === 'active' || r.status === 'paused').map((r) => loadIbParts(r, repos, target)))

/** Whether the booked entries of the run's latest cycle pass the books check and the cycle-end check. A run with no cycle passes. */
function holds(parts: IbParts, target: ISODate): boolean {
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return true
  try {
    checkBooked(parts, cycle, target)
    return true
  } catch (e) {
    if (e instanceof DomainError) return false
    throw e
  }
}

/**
 * Every live run of `runs` that passes the books check and the cycle-end check on its booked entries before the change and fails them after
 * it, ascending id. A run that failed before is not the change's fault, and a closed run is not read. Its latest cycle only: the only one
 * that assumes a split. A split change is not held against the assumed days of another run.
 */
export function brokenBy(runs: readonly IbParts[], change: (parts: IbParts) => IbParts, target: ISODate): number[] {
  return runs.filter((p) => isLive(p) && holds(p, target) && !holds(change(p), target)).map((p) => p.run.id).sort((a, b) => a - b)
}

/** Every live run of `runs` whose latest cycle ends with the change and did not end before, ascending id. `day` is the split's day. */
export function endedBy(runs: readonly IbParts[], change: (parts: IbParts) => IbParts, target: ISODate, day: ISODate): number[] {
  const horizon = horizonOf(target, [day])
  const ends = (parts: IbParts): boolean => {
    const cycle = parts.cycles.at(-1)
    return cycle !== undefined && endsCycleAfter(parts, cycle, horizon, null) !== null
  }
  return runs.filter((p) => isLive(p) && !ends(p) && ends(change(p))).map((p) => p.run.id).sort((a, b) => a - b)
}

/**
 * Runs a check of the entering or removing run's own write; a refusal the owner clears on this run (`ib-settle-first`, `ib-split-answer-first`)
 * is answered, not thrown, for the caller to throw after the other runs are checked: a sibling's refusal, which the owner cannot clear here,
 * is the one that stays. Any other error is thrown at once.
 */
export function refusedUntilSettled(check: () => void): DomainError | null {
  try {
    check()
    return null
  } catch (e) {
    if (e instanceof DomainError && (e.kind === 'ib-settle-first' || e.kind === 'ib-split-answer-first')) return e
    throw e
  }
}

/**
 * After an owner's split dated `effectiveOn` is stored: every run of `runs` held `split-suspected` whose open hold the split explains
 * (`explainsHold`, the window a recorded split releases by) ends its hold on the order day and is active again. Call inside the runs' locks.
 */
export async function releaseExplainedSiblings(runs: readonly IbRunRow[], deps: IbSplitDeps, effectiveOn: ISODate): Promise<void> {
  const { repos, now } = deps
  for (const r of runs) {
    if (r.status !== 'paused' || r.holdReason !== 'split-suspected') continue
    const hold = openSplitHold(await repos.ibHoldRepo.listForRun(r.id))
    if (hold === null || !explainsHold(hold, effectiveOn)) continue
    await repos.ibHoldRepo.closeOpen(r.id, orderDay(now))
    await repos.ibRunRepo.updateStatus(r.id, 'active', null)
    console.log('ib split hold released by an owner\'s split:', { runId: r.id, splitOn: effectiveOn })
  }
}
