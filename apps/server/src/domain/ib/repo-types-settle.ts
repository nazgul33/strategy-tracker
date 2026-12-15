import type { ISODate } from '@st/core'
import type { NewIbFill } from './repo-types-fills'

export type IbSettledHow = 'assumed' | 'manual'
export interface IbSettledDayRow {
  runId: number; tradeDate: ISODate; how: IbSettledHow
  /** The settle or cycle end that wrote the mark; null for a mark written before 0038 or by `mark`. */
  settleId: number | null
  createdAt: string
}
export type IbSettleHow = 'assumed' | 'manual' | 'close'
/** What a settle (or an accepted cycle end) records about itself. */
export interface IbSettleRecord { cycleId: number; how: IbSettleHow; endedCycle: boolean }
/**
 * `at`: created_at in epoch ms (read by the database, as `status()` reads its instants).
 * `fillIds`: the ids of the fills that carry the record's id now, ascending; `fillCount` is their number.
 */
export interface IbSettleRow {
  id: number; runId: number; cycleId: number; how: IbSettleHow; endedCycle: boolean; fillHighId: number; correctionHighId: number
  at: number; fillCount: number; fillIds: number[]
}
/** A fill a settle was to delete is gone (or is not the run's): the day changed under the caller, and nothing was written. */
export class IbDayChangedError extends Error {
  constructor() {
    super('ib day changed')
    this.name = 'IbDayChangedError'
  }
}
export interface IbSettledDayRepo {
  /** Ascending tradeDate. */
  listForRun(runId: number): Promise<IbSettledDayRow[]>
  /** Marks the day; a mark that is already there is kept as it is. */
  mark(runId: number, tradeDate: ISODate, how: IbSettledHow): Promise<void>
  /**
   * One transaction: the fills of the run in `deleteIds` are deleted (a duplicate id counts once), the record, the fills (each with its `settle_id`), a mark per day with its `settle_id` (an existing mark is kept as it is),
   * then the record's `fill_high_id` and `correction_high_id` (the run's greatest ids after the deletes, 0 for none). Nothing at all, `{ settleId: null, fillIds: [] }`,
   * when `days`, `fills` and `deleteIds` are all empty and the record does not end the cycle (an end is always recorded: it locks the cycle). A fill of another run throws before anything is written.
   * A delete id that is gone, or is not the run's: `IbDayChangedError`, and nothing is written (the deletes made so far are rolled back).
   */
  settle(
    runId: number, record: IbSettleRecord, days: { tradeDate: ISODate; how: IbSettledHow }[], fills: NewIbFill[], deleteIds?: readonly number[],
  ): Promise<{ settleId: number | null; fillIds: number[] }>
}
export interface IbSettleRepo {
  /** The newest record (greatest id) of the run's cycle; null for none. */
  latestForCycle(runId: number, cycleId: number): Promise<IbSettleRow | null>
  /** Null for no record of that run. */
  get(runId: number, id: number): Promise<IbSettleRow | null>
  /** One transaction: the fills and the marks that carry the record's id, then the record. False, nothing deleted, for no record of the run. */
  undo(runId: number, id: number): Promise<boolean>
}
