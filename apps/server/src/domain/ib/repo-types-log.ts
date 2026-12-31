import type { ISODate } from '@st/core'
import type { IbDayKind, IbRef } from '@st/strategies/infinite-buying'

export type IbLogKind = 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused' | 'changed' | 'cancelled'
/** How an orders message reached the owner: not yet, on Telegram, on the web page, or not at all. */
export type IbDelivery = 'pending' | 'telegram' | 'web' | 'none'
export interface IbDayLogRow {
  id: number; runId: number; tradeDate: ISODate; kind: IbLogKind
  stateJson: string; ordersJson: string; explainJson: string; engineVersion: number; createdAt: string
  /** Null for a row that sends no message and for every row written before the column (read as delivered). */
  delivery: IbDelivery | null
  /** The parts of the day's plan the row's message carried; null for a row that names none. */
  parts: 'limit' | 'close' | 'both' | null
}
/** A log row without its texts (the state, the orders and the explanation): what `latestForDate` answers, for the reads that only need the row's identity, kind or delivery. */
export type IbDayLogHead = Omit<IbDayLogRow, 'stateJson' | 'ordersJson' | 'explainJson'>
/** `at`: the moment the row is written, in epoch seconds, from the writer's own clock; absent, the database's now. */
export type NewIbDayLog = Omit<IbDayLogRow, 'id' | 'createdAt' | 'delivery' | 'parts'> & { at?: number; delivery?: IbDelivery | null; parts?: IbDayLogRow['parts'] }
/**
 * What the assumption reads of a morning or resend row: the orders as text and the cycle number of its state, null when the state has none.
 * `sentAt`: when the row was written, in epoch seconds (the column has second precision; rows of one second tie and the id orders them).
 */
export interface IbSentRow { id: number; tradeDate: ISODate; ordersJson: string; cycleSeq: number | null; sentAt: number; delivery: IbDelivery | null }
/** A reference source a log row may hold: today's, and `last-close`, which rows logged before G1 hold (no code writes it any more). */
export type IbLoggedRefSource = IbRef['source'] | 'last-close'

/** A log row's few fields, its state's read in SQL: each null when the state is not JSON, lacks the field or holds another type. `at`: epoch seconds of created_at. */
export interface IbLogLight {
  id: number; tradeDate: ISODate; kind: IbLogKind; at: number
  /** The state's integer cycleSeq, null when it holds none. */
  cycleSeq: number | null
  stateKind: IbDayKind | null; reverseDay: number | null; t: string | null
  refPrice: bigint | null; refSource: IbLoggedRefSource | null; lastClose: bigint | null
}
export type IbDayLogRowAt = IbDayLogRow & { at: number }
export interface IbDayLogRepo {
  insert(row: NewIbDayLog): Promise<number>
  get(runId: number, id: number): Promise<IbDayLogRow | null>
  /** The newest row of the given kinds dated `tradeDate`, without its texts (`IbDayLogHead`); `get` reads the whole row. */
  latestForDate(runId: number, tradeDate: ISODate, kinds: readonly IbLogKind[]): Promise<IbDayLogHead | null>
  /**
   * Rows of kind morning or resend with tradeDate on or after `from`, ascending id, without the state and the explanation.
   * `cycleSeq` is the integer `cycleSeq` of the row's state; null when the state is not JSON, has no such integer, or holds another kind of value.
   */
  listSent(runId: number, from: ISODate): Promise<IbSentRow[]>
  /** The same rows for the given trade dates only (every morning and resend row of those days, ascending id); none for no date. */
  sentForDates(runId: number, tradeDates: readonly ISODate[]): Promise<IbSentRow[]>
  /** Every row of the run, ascending id. */
  listLight(runId: number): Promise<IbLogLight[]>
  /** Every row of the run dated `tradeDate`, whole, ascending id. */
  listForDate(runId: number, tradeDate: ISODate): Promise<IbDayLogRowAt[]>
  /** Writes the row's delivery, by id. */
  setDelivery(id: number, delivery: IbDelivery): Promise<void>
  /** Every row whose delivery is 'pending' becomes 'none'; the count. */
  sweepPendingDelivery(): Promise<number>
  /** The newest `morning` or `resend` row of every run and day that has no row in `ib_day_plans`, ascending id; `at`: epoch seconds of created_at. */
  unplanned(): Promise<{ id: number; runId: number; tradeDate: ISODate; at: number }[]>
}
