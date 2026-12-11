import type { ISODate } from '@st/calendar'

/**
 * Whether an IB run whose latest cycle is `cycle` assumes a split of `day`: a cycle that began after the day assumes nothing of it; one that
 * began on the day or before, or none (or one that could not be read), does.
 */
export function cycleAssumes(cycle: { startDate: ISODate } | null, day: ISODate): boolean {
  return cycle === null || cycle.startDate <= day
}
