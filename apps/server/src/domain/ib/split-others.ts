import { DomainError, type ISODate } from '@st/core'
import type { PriceSplitRepo } from '../repo-types'
import type { SplitEventRepo } from '../run-split-types'
import type { OpenSplitRepos } from '../split-open'
import { asOfDay, countsOn } from './closed'
import { endsCycleAfter, horizonOf } from './cycle-end'
import { checkBooked } from './entry'
import { loadIbParts, type IbLoadRepos, type IbParts } from './load'
import type { NyNow } from './order-day'
import type { IbCorrectionRepo, IbRunRepo, IbRunRow } from './repo-types'

export interface IbSplitDeps {
  repos: IbLoadRepos & OpenSplitRepos & { priceSplitRepo: PriceSplitRepo; ibRunRepo: IbRunRepo; ibCorrectionRepo: IbCorrectionRepo; splitEventRepo: SplitEventRepo }
  now: NyNow
}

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
