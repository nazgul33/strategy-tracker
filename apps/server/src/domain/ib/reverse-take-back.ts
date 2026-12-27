import { DomainError, type ISODate } from '@st/core'
import { withRunLock } from '../run-lock'
import { endedNow, IbNotFoundError } from './entry'
import type { IbRunRow } from './repo-types'
import { rawOnPriceOn, rawReverseOn, reverseScheduleOf } from './reverse-change'
import { readLocked, type IbReadDeps } from './runs'

/**
 * Takes back the latest cycle's change row dated `date`, which applies from a day after the order day. Under the run lock, in this order: a
 * closed run (read under the lock) is `ib-run-closed`; then `readLocked`: a latest cycle that has ended (`endedNow`, the settings save's rule)
 * is `ib-cycle-closed` (one that waits to be settled is not ended); no row of the latest cycle dated `date` is IbNotFoundError; a row dated on or before the order day
 * already applies: `ib-reverse-change-applies`. Otherwise the row is deleted and the run's values are set to the raw values the cycle's schedule
 * without the row gives for the order day, so a default stays null. Sends nothing and writes no log row.
 */
export function takeBackReverseChange(run: IbRunRow, date: ISODate, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { parts, cycle, morning, waiting, target } = await readLocked(run, deps)
    if (parts.run.status === 'closed') throw new DomainError('ib-run-closed')
    if (endedNow(morning, waiting, await deps.repos.ibSettleRepo.latestForCycle(run.id, cycle.id))) throw new DomainError('ib-cycle-closed')
    const own = (parts.reverseChanges ?? []).filter((c) => c.cycleId === cycle.id)
    if (!own.some((c) => c.effectiveOn === date)) throw new IbNotFoundError()
    if (date <= target) throw new DomainError('ib-reverse-change-applies')
    const without = own.filter((c) => c.effectiveOn !== date)
    const schedule = reverseScheduleOf(cycle, without)
    if (!(await deps.repos.ibReverseChangeRepo.takeBack(run.id, cycle.id, date, rawReverseOn(schedule, target), rawOnPriceOn(schedule, target)))) throw new IbNotFoundError()
  })
}
