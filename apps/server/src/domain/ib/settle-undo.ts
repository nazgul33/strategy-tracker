import { DomainError, type ISODate } from '@st/core'
import { withRunLock } from '../run-lock'
import { endsCycleAfter, horizonOf } from './cycle-end'
import { beginWrite, checkBooked, IbNotFoundError } from './entry'
import { cycleFillRows, type IbParts } from './load'
import type { IbCycleRow, IbRunRow, IbSettleHow, IbSettleRow } from './repo-types'
import type { IbReadDeps } from './runs'
import { openNextCycle } from './settle'

/**
 * The newest settle record of the latest cycle, as the run page shows it. `days`: the marks that carry its id, ascending; `fills`: the fills
 * that carry it now (an edited fill still counts, a deleted one does not); `at`: an ISO instant.
 * `blockedBy` 'ended-cycle': the record ended the cycle (a settle, or a `close` record); 'later-entry': a fill or a correction was written
 * after it; 'ends-cycle' and 'books': the Undo's own checks on the entries without the record's fills would refuse it (`undoRefusal`); null:
 * it can be undone.
 */
export interface IbLastSettleView {
  id: number; how: IbSettleHow; days: ISODate[]; fills: number; at: string; undoable: boolean
  blockedBy: 'ended-cycle' | 'later-entry' | 'ends-cycle' | 'books' | null
}

/** A fill or a correction of the run with an id above the record's high ids was written after it. */
const hasLaterEntry = (parts: Pick<IbParts, 'fills' | 'corrections'>, row: IbSettleRow): boolean =>
  parts.fills.some((f) => f.id > row.fillHighId) || parts.corrections.some((c) => c.id > row.correctionHighId)

/**
 * The part of `undoIbSettle` after the record checks: the booked entries without the record's fills and marks must pass the books check
 * (`checkBooked`: its own code, why 'books'), then the cycle must not end or look ended without them (`ib-undo-ends-cycle`, why 'ends-cycle').
 * Null when neither refuses. The Undo and the run detail's `blockedBy` both ask this one rule.
 */
export function undoRefusal(parts: IbParts, row: IbSettleRow, cycle: IbCycleRow, target: ISODate): { code: string; why: 'ends-cycle' | 'books' } | null {
  const gone = new Set(row.fillIds)
  const then = { ...parts, fills: parts.fills.filter((f) => !gone.has(f.id)), settled: parts.settled.filter((d) => d.settleId !== row.id) }
  try {
    checkBooked(then, cycle, target)
  } catch (e) {
    if (e instanceof DomainError) return { code: e.kind, why: 'books' }
    throw e
  }
  const horizon = horizonOf(target, cycleFillRows(then, cycle).map((f) => f.filledOn))
  return endsCycleAfter(then, cycle, horizon, null) !== null ? { code: 'ib-undo-ends-cycle', why: 'ends-cycle' } : null
}

/** Null when the latest cycle has no record (`row` is its newest one). `target`: the order day the books are read for. */
export function lastSettleView(parts: IbParts, row: IbSettleRow | null, target: ISODate): IbLastSettleView | null {
  if (row === null) return null
  const blockedBy = row.endedCycle ? 'ended-cycle' : hasLaterEntry(parts, row) ? 'later-entry' : (undoRefusal(parts, row, parts.cycles.at(-1)!, target)?.why ?? null)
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
 * fills and marks must pass the books check and the cycle-end check on their own (their own codes, no remap to `ib-settle-first`), and the
 * cycle must not end or look ended without them (`ib-undo-ends-cycle`: an older fill edited after the settle can rest on its fills, and
 * the days come back as assumed days that hold nothing back). An Undo never ends a cycle, so it asks no acceptance.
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
    const refusal = undoRefusal(parts, row, cycle, target)
    if (refusal !== null) throw new DomainError(refusal.code)
    const days = parts.settled.filter((d) => d.settleId === row.id).map((d) => d.tradeDate)
    if (!(await deps.repos.ibSettleRepo.undo(current.id, row.id))) throw new IbNotFoundError()
    await openNextCycle(current, deps, target)
    return { days, fills: row.fillCount }
  })
}
