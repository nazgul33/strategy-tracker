import { DomainError, type ISODate } from '@st/core'
import type { PriceSplitRepo } from '../repo-types'
import { asOfDay, countsOn } from './closed'
import { endsCycleAfter, horizonOf } from './cycle-end'
import { checkBooked } from './entry'
import { loadIbParts, type IbLoadRepos, type IbParts } from './load'
import { orderDay, type NyNow } from './order-day'
import type { IbCorrectionRepo, IbRunRepo, IbRunRow } from './repo-types'
import { releaseExplainedHold } from './split-hold'

export interface IbSplitDeps { repos: IbLoadRepos & { priceSplitRepo: PriceSplitRepo; ibRunRepo: IbRunRepo; ibCorrectionRepo: IbCorrectionRepo }; now: NyNow }

export const isLive = (run: Pick<IbRunRow, 'status'>): boolean => run.status === 'active' || run.status === 'paused'

/**
 * The parts of the runs of `runs` that count on `day` (`countsOn`: active and paused ones, and a closed one whose close date is on or after
 * `day`), as of the order day `target` (a closed run is read as of its close date). Call inside their locks (`withTickerLocks`).
 */
export const partsOn = (runs: readonly IbRunRow[], repos: IbSplitDeps['repos'], target: ISODate, day: ISODate): Promise<IbParts[]> =>
  Promise.all(runs.filter((r) => countsOn(r, day)).map((r) => loadIbParts(r, repos, target)))

/** Whether the booked entries of the run's latest cycle pass the books check and the cycle-end check. A run with no cycle passes. */
export function holds(parts: IbParts, target: ISODate): boolean {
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
 * Every run of `runs` that counts on `day` (`countsOn`) and passes the books check and the cycle-end check on its booked entries before the
 * change and fails them after it, ascending id. A run that failed before is not the change's fault. A closed run is judged at the order day
 * it is read as of (`asOfDay`). Its latest cycle only: the only one that assumes a split. A split change is not held against the assumed
 * days of another run.
 */
export function brokenBy(runs: readonly IbParts[], change: (parts: IbParts) => IbParts, target: ISODate, day: ISODate): number[] {
  return runs.filter((p) => countsOn(p.run, day) && holds(p, asOfDay(p.run, target)) && !holds(change(p), asOfDay(p.run, target)))
    .map((p) => p.run.id).sort((a, b) => a - b)
}

/**
 * Every run of `runs` that counts on `countsDay` (the split's `day` unless told otherwise) whose latest cycle ends with the change and did not
 * end before, ascending id. `day` is the split's day; the horizon runs from the run's own order day (`asOfDay`).
 */
export function endedBy(runs: readonly IbParts[], change: (parts: IbParts) => IbParts, target: ISODate, day: ISODate, countsDay: ISODate = day): number[] {
  const ends = (parts: IbParts): boolean => {
    const cycle = parts.cycles.at(-1)
    return cycle !== undefined && endsCycleAfter(parts, cycle, horizonOf(asOfDay(parts.run, target), [day]), null) !== null
  }
  return runs.filter((p) => countsOn(p.run, countsDay) && !ends(p) && ends(change(p))).map((p) => p.run.id).sort((a, b) => a - b)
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
 * No orders are sent for a released run (spec decision 7 ties the send to a recorded provider split; the run page's `sent` and "Resend" cover it).
 * The split and its answer are stored already: a run that cannot be released is logged and the others go on, and the entry stands.
 */
export async function releaseExplainedSiblings(runs: readonly IbRunRow[], deps: IbSplitDeps, effectiveOn: ISODate): Promise<void> {
  for (const r of runs) {
    if (r.status !== 'paused' || r.holdReason !== 'split-suspected') continue
    try {
      await releaseExplainedHold(deps.repos, r.id, effectiveOn, orderDay(deps.now), 'an owner\'s split', { runId: r.id, splitOn: effectiveOn })
    } catch (e) {
      console.error('ib split hold not released by an owner\'s split:', { runId: r.id, splitOn: effectiveOn }, String(e))
    }
  }
}
