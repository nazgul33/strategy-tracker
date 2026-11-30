import { assumption } from './assumed'
import { bookedSliceOf, type IbParts, type IbSlice } from './load'
import type { IbCorrectionRow, IbCycleRow } from './repo-types'

/**
 * The books the app shows: `bookedSliceOf` plus, for the latest cycle, the assumed fills.
 * `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default.
 */
export function sliceOf(parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[] = parts.corrections): IbSlice {
  const booked = bookedSliceOf(parts, cycle, corrections)
  const assumed = assumption(parts, cycle, corrections).days.flatMap((d) => d.fills)
  return assumed.length === 0 ? booked : { ...booked, fills: [...booked.fills, ...assumed] }
}
