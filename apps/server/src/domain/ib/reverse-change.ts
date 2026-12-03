import type { IbReverseSchedule } from '@st/strategies/infinite-buying'
import type { IbCycleRow, IbReverseChangeRow } from './repo-types'

/**
 * The cycle's threshold schedule: the value it opened with and its own change rows, in the order given (`ibReverseChangeRepo.listForRun`:
 * ascending day within a cycle). Undefined when the cycle has no value (null or absent) and no row of `changes` is its own, so that a
 * default cycle's params carry no `reverse` key.
 */
export function reverseScheduleOf(cycle: IbCycleRow, changes: readonly IbReverseChangeRow[] | undefined): IbReverseSchedule | undefined {
  const own = (changes ?? []).filter((c) => c.cycleId === cycle.id)
  const openTenths = cycle.reverseAboveTenths ?? null
  if (openTenths === null && own.length === 0) return undefined
  return { openTenths, changes: own.map((c) => ({ from: c.effectiveOn, tenths: c.reverseAboveTenths })) }
}
