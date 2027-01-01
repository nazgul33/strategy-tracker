import type { ISODate } from '@st/core'
import type { IbHoldEvidence } from './repo-types'
import type { NewIbDayLog } from './repo-types-log'

export type IbPlanPartName = 'limit' | 'close'
export type IbPlanPriceSource = 'premarket' | 'regular' | 'candle' | 'last-close' | 'provisional-close'
/** `at`: the moment the price was seen, epoch seconds, null when it was not kept. `candle`: only for the source `candle`. */
export interface IbPlanPrice { price: bigint; source: IbPlanPriceSource; at: number | null; candle: { size: '30m' | '1h'; startAt: number } | null }
export interface IbDayPartRow {
  id: number; runId: number; tradeDate: ISODate; part: IbPlanPartName
  cycleSeq: number | null; ordersJson: string; price: IbPlanPrice | null; engineVersion: number
  /** Epoch seconds, from the app's clock. */
  fixedAt: number
}
export type IbDayPartFull = IbDayPartRow & { stateJson: string; explainJson: string }
export type NewIbDayPart = Omit<IbDayPartFull, 'id'>
export interface IbDayPlanRepo {
  /**
   * One transaction: the parts (of one run and day) and the log row. Null, and nothing written, when one of the parts exists, the day has a
   * cancel mark, a `limit` part is given while a `close` part exists, or a `close` part is given with no `limit` part stored or given. Answers the log row's id.
   */
  fix(parts: readonly NewIbDayPart[], log: NewIbDayLog): Promise<number | null>
  /** Rows dated on or after `from`, without state and explanation; ascending trade date, `limit` before `close`. */
  listFrom(runId: number, from: ISODate): Promise<IbDayPartRow[]>
  forDates(runId: number, dates: readonly ISODate[]): Promise<IbDayPartRow[]>
  /** The day's rows, whole, `limit` before `close`. */
  full(runId: number, day: ISODate): Promise<IbDayPartFull[]>
  /** Inserts the rows of a day that has none; the count written (0 when the day has a part). For the backfill only. */
  backfill(parts: readonly NewIbDayPart[]): Promise<number>
}
/** Why the day's sent orders are void: a split of `splitOn`, or the owner's own pause (decision 17). */
export type IbCancelBy = { cause: 'split'; splitOn: ISODate } | { cause: 'pause' }
export interface IbDayCancelRow { tradeDate: ISODate; by: IbCancelBy }
/** What a cancel writes at once (`IbDayCancelRepo.cancel`). */
export interface IbCancelWrite {
  runId: number; tradeDate: ISODate; by: IbCancelBy
  /** The `cancelled` row; null when the day has nothing fixed, and then no mark, row or day hold is written. */
  row: NewIbDayLog | null
  /** The end of the day hold that starts on `tradeDate`. */
  dayHoldTo: ISODate
  /** With it the run is also paused, with an open hold from `tradeDate`: the owner's own, or `split-suspected` with this evidence. */
  pause?: IbHoldEvidence | 'owner'
}
export interface IbDayCancelRepo {
  listFrom(runId: number, from: ISODate): Promise<IbDayCancelRow[]>
  get(runId: number, day: ISODate): Promise<IbDayCancelRow | null>
  /** False when the day has its mark already: the first cause stands. */
  put(runId: number, day: ISODate, by: IbCancelBy): Promise<boolean>
  /**
   * One transaction, all or nothing: the pause (when given), and the day's mark, its `cancelled` row and its day hold. A mark that is there is
   * kept (the first cause stands); the row is written only while the day has no `cancelled` row, and the day hold with it unless there is one.
   * Answers the row's id, null when no row was written. Only on the top-level repositories, never inside an open transaction.
   */
  cancel(write: IbCancelWrite): Promise<number | null>
}
