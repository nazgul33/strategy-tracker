import { DomainError, type ISODate } from '@st/core'
import { withRunLock } from '../run-lock'
import { beginWrite, checkBooked, IbNotFoundError } from './entry'
import type { IbParts } from './load'
import type { IbRunRow, IbSettleHow, IbSettleRow } from './repo-types'
import type { IbReadDeps } from './runs'
import { openNextCycle } from './settle'

/**
 * The newest settle record of the latest cycle, as the run page shows it. `days`: the marks that carry its id, ascending; `fills`: the fills
 * that carry it now (an edited fill still counts, a deleted one does not); `at`: an ISO instant.
 * `blockedBy` 'ended-cycle': the record ended the cycle (a settle, or a `close` record); 'later-entry': a fill or a correction was written
 * after it; null: it can be undone.
 */
export interface IbLastSettleView {
  id: number; how: IbSettleHow; days: ISODate[]; fills: number; at: string; undoable: boolean; blockedBy: 'ended-cycle' | 'later-entry' | null
}

/** A fill or a correction of the run with an id above the record's high ids was written after it. */
const hasLaterEntry = (parts: Pick<IbParts, 'fills' | 'corrections'>, row: IbSettleRow): boolean =>
  parts.fills.some((f) => f.id > row.fillHighId) || parts.corrections.some((c) => c.id > row.correctionHighId)

/** Null when the latest cycle has no record (`row` is its newest one). */
export function lastSettleView(parts: IbParts, row: IbSettleRow | null): IbLastSettleView | null {
  if (row === null) return null
  const blockedBy = row.endedCycle ? 'ended-cycle' : hasLaterEntry(parts, row) ? 'later-entry' : null
  return {
    id: row.id, how: row.how, days: parts.settled.filter((d) => d.settleId === row.id).map((d) => d.tradeDate), fills: row.fillCount,
    at: new Date(row.at).toISOString(), undoable: blockedBy === null, blockedBy,
  }
}

/**
 * Undoes the newest settle record of the latest cycle: its fills (as they stand now), its marks and the record are deleted, and the days
 * come back as assumed days. Under the run lock, in this order: no such record of the run (`IbNotFoundError`); a record that ended the
 * cycle, a cycle that is not the latest or one that has ended (`ib-cycle-closed`); a record that is not the newest of its cycle
 * (`ib-settle-not-latest`); a fill or a correction written after it (`ib-settle-has-later`); then the booked entries without the record's
 * fills and marks must pass the books check and the cycle-end check on their own (their own codes, no remap to `ib-settle-first`). Removing
 * the fills of a cycle that has not ended cannot end it, so no cycle-end acceptance is asked.
 */
export function undoIbSettle(run: IbRunRow, settleId: number, deps: IbReadDeps): Promise<{ days: ISODate[]; fills: number }> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    const row = await deps.repos.ibSettleRepo.get(current.id, settleId)
    if (row === null) throw new IbNotFoundError()
    const cycle = parts.cycles.at(-1)!
    if (row.endedCycle || row.cycleId !== cycle.id || ended) throw new DomainError('ib-cycle-closed')
    if ((await deps.repos.ibSettleRepo.latestForCycle(current.id, cycle.id))?.id !== row.id) throw new DomainError('ib-settle-not-latest')
    if (hasLaterEntry(parts, row)) throw new DomainError('ib-settle-has-later')
    const gone = new Set(row.fillIds)
    checkBooked({ ...parts, fills: parts.fills.filter((f) => !gone.has(f.id)), settled: parts.settled.filter((d) => d.settleId !== row.id) }, cycle, target)
    const days = parts.settled.filter((d) => d.settleId === row.id).map((d) => d.tradeDate)
    if (!(await deps.repos.ibSettleRepo.undo(current.id, row.id))) throw new IbNotFoundError()
    await openNextCycle(current, deps, target)
    return { days, fills: row.fillCount }
  })
}
