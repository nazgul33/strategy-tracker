import type { ISODate } from '@st/core'
import type { IbDayPlace } from '@st/strategies/infinite-buying'

export interface IbFillRow {
  id: number; runId: number; side: 'buy' | 'sell'; shares: number; price: bigint; fee: number; filledOn: ISODate
  source: 'manual' | 'capture' | 'assumed'; orderKind: string | null
  /** The price of the order the fill answers, null when it is not known. */
  orderPrice: bigint | null
  /** Where in its day the fill happened; every fill booked before the column existed is `close`. */
  dayPart: IbDayPlace
  createdAt: string
}
/** `dayPart` absent: the fill is at the close. */
export type NewIbFill = Omit<IbFillRow, 'id' | 'createdAt' | 'dayPart'> & { dayPart?: IbDayPlace }
/** What an accepted cycle end writes with a write that is no settle (decision 16): a record `{ how: 'close', endedCycle: true }`, ruling B's fills and an `assumed` mark for each day. The record is written even when `days` and `fills` are empty. */
export interface IbClosing { cycleId: number; days: ISODate[]; fills: NewIbFill[] }
/** An edit never changes orderPrice, and changes the source only of an assumed fill, which becomes manual. `dayPart` absent: the stored one stays. */
export type IbFillPatch = Pick<IbFillRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind'> & { dayPart?: IbDayPlace }
export interface IbFillRepo {
  /** Ascending filledOn, then id. */
  listForRun(runId: number): Promise<IbFillRow[]>
  get(runId: number, id: number): Promise<IbFillRow | null>
  /** With `closing` (an accepted cycle end, decision 16): the write and the closing record, in one transaction; nothing of either stays when one fails. */
  insert(f: NewIbFill, closing?: IbClosing): Promise<number>
  update(runId: number, id: number, patch: IbFillPatch, closing?: IbClosing): Promise<void>
  deleteById(runId: number, id: number, closing?: IbClosing): Promise<void>
}

export interface IbCorrectionRow {
  id: number; runId: number; kind: 'split' | 'manual' | 'none' | 'cash'; effectiveOn: ISODate
  ratioNum: number | null; ratioDen: number | null; shares: number | null; avgPrice: bigint | null; amountCents: number | null
  note: string | null; createdAt: string
}
export type NewIbCorrection = Omit<IbCorrectionRow, 'id' | 'createdAt'>
/** A run's answer to an owner's split, written with the owner's row: `replaceId` is the run's own correction it replaces (null for none). */
export interface IbOwnerAnswer { entry: NewIbCorrection; replaceId: number | null; closing?: IbClosing }
export interface IbCorrectionRepo {
  /** Ascending effectiveOn, then id. */
  listForRun(runId: number): Promise<IbCorrectionRow[]>
  /** With `closing`: the correction and the closing record, in one transaction. */
  insert(c: NewIbCorrection, closing?: IbClosing): Promise<number>
  deleteById(runId: number, id: number): Promise<void>
}
