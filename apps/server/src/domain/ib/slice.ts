import { DomainError, type ISODate } from '@st/core'
import { assumption, countedFillsOf } from './assumed'
import { bookedSliceOf, type IbParts, type IbSlice } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'

/**
 * The books the app shows: `bookedSliceOf` plus, for the latest cycle, the assumed fills: those of the assumed days and the early take-profits.
 * `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default.
 */
export function sliceOf(parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[] = parts.corrections): IbSlice {
  const booked = bookedSliceOf(parts, cycle, corrections)
  const assumed = countedFillsOf(assumption(parts, cycle, corrections, booked))
  return assumed.length === 0 ? booked : { ...booked, fills: [...booked.fills, ...assumed] }
}

/**
 * The check a write dated `day` adds to its own. `now`: the run as stored; `then`: the run as it would be after the write. Both carry
 * `cycle` as their latest.
 * A write mostly turns assumed days into misfits (a deposit can also bring one back), and it may turn the days dated on or after `day`:
 * assumed fills of later days never refuse a write. Throws DomainError('ib-settle-first') when an assumed day before `day` that counts now (no flag, at least one fill) is a
 * misfit then: the owner settles that day first.
 * Answers the first of the two slices the cycle-end check reads (`checkSettleFirst`): the would-be booked entries plus the fills, as they
 * count then, of the assumed days before `day` and of the early take-profits before it. The second is `sliceOf(then, cycle)`, with every
 * assumed fill that counts then: a write is refused for a cycle end only when both show it, so that an assumed buy dated on or after `day`
 * that keeps the cycle alive is not left out.
 */
export function writeSliceOf(now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate): IbSlice {
  const assumedThen = assumption(then, cycle)
  const earlierThen = assumedThen.days.filter((d) => d.date < day)
  const misfitThen = new Set(earlierThen.filter((d) => d.flag === 'misfit').map((d) => d.date))
  const countsNow = (): boolean => assumption(now, cycle).days.some((d) => misfitThen.has(d.date) && d.flag === null && d.fills.length > 0)
  if (misfitThen.size > 0 && countsNow()) throw new DomainError('ib-settle-first')
  const booked = bookedSliceOf(then, cycle)
  const earlyFills = assumedThen.early.filter((e) => e.date < day).flatMap((e) => (e.fill === null ? [] : [e.fill]))
  return { ...booked, fills: [...booked.fills, ...earlierThen.flatMap((d) => d.fills), ...earlyFills] }
}
