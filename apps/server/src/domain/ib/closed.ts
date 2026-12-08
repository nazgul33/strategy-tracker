import { nextTradingDay } from '@st/calendar'
import { DomainError, type ISODate } from '@st/core'
import type { IbRunRow } from './repo-types'
import { IbClosedAfterError } from './write-errors'

export type ClosedRun = Pick<IbRunRow, 'status' | 'closedOn'>

/** The New York date a closed run was closed; null for a run that is not closed and for a closed row with no date. */
export const closedOnOf = (run: ClosedRun): ISODate | null => (run.status === 'closed' ? run.closedOn : null)

/** Whether `day` is after the close date `closedOn` (never when there is none): the close date itself is not after it. */
export const isAfterClose = (closedOn: ISODate | null, day: ISODate): boolean => closedOn !== null && day > closedOn

/** Whether `day` is after the run's close date (never for a run with none). */
export const afterClose = (run: ClosedRun, day: ISODate): boolean => isAfterClose(closedOnOf(run), day)

/** The order day a reader of the run works with: `day` itself, or for a closed run the earlier of `day` and the trading morning after its close. */
export function asOfDay(run: ClosedRun, day: ISODate): ISODate {
  const closedOn = closedOnOf(run)
  if (closedOn === null) return day
  const morning = nextTradingDay(closedOn)
  return day < morning ? day : morning
}

/** Refuses a write dated after the run's close date. */
export function refuseAfterClose(run: ClosedRun, day: ISODate): void {
  const closedOn = closedOnOf(run)
  if (closedOn !== null && isAfterClose(closedOn, day)) throw new IbClosedAfterError(closedOn)
}

/** Refuses a write to a closed run. */
export function refuseClosed(run: Pick<IbRunRow, 'status'>): void {
  if (run.status === 'closed') throw new DomainError('ib-run-closed')
}

/** Whether the run counts on `day`: an active or paused run always, a closed one up to and including its close date. */
export function countsOn(run: ClosedRun, day: ISODate): boolean {
  if (run.status === 'active' || run.status === 'paused') return true
  const closedOn = closedOnOf(run)
  return closedOn !== null && day <= closedOn
}
