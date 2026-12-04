import type { ISODate } from '@st/core'
import { assumption } from './assumed'
import type { IbParts } from './load'
import type { IbCycleRow } from './repo-types'

/**
 * The days whose early take-profit counts as assumed in `now` and no longer fits the run's books in `then` (`misfit`): the write that makes
 * `then` out of `now` makes those sales stop counting. A day that is gone from `then` (the write settled it) is not one. `then` is judged
 * only when `now` has an assumed early entry.
 */
export function earlyLostDates(now: IbParts, then: IbParts, cycle: IbCycleRow): ISODate[] {
  const assumed = assumption(now, cycle).early.filter((e) => e.why === 'assumed')
  if (assumed.length === 0) return []
  const misfit = new Set(assumption(then, cycle).early.filter((e) => e.why === 'misfit').map((e) => e.date))
  return assumed.map((e) => e.date).filter((d) => misfit.has(d))
}
