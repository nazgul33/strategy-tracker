import type { ISODate } from '@st/core'
import type { DecisionRecord, IntakeReads, NewVisionDecision } from '../vision-records-types'
import type { IbClosing, NewIbFill } from './repo-types-fills'

export type IbPendingStatus = 'pending' | 'confirmed' | 'rejected'
export interface IbPendingRow {
  id: number; runId: number; captureId: number; side: 'buy' | 'sell'; shares: number; price: bigint
  /** Cents; null: worked out at confirm from the cycle's fee rate. */
  fee: number | null
  filledOn: ISODate
  /** False: the screenshot had no date and the reading day was used. */
  dateRead: boolean
  /** Price of the booked, waiting or rejected entry, or of another row of the same screenshot, this may duplicate. */
  dupPrice: bigint | null
  /** Read from the screenshot; null when the view has none or showed 0. */
  orderPrice: bigint | null
  /** The kind of the order the row was labelled against when it was stored; null for none (and for every row that predates the column). */
  orderKind: string | null
  status: IbPendingStatus; createdAt: string
}
export type NewIbPending = Omit<IbPendingRow, 'id' | 'status' | 'createdAt' | 'orderKind'>
export type IbPendingPatch = Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind'>
export interface IbPendingRepo {
  /** Ascending filledOn, then id; every status when omitted. */
  listForRun(runId: number, status?: IbPendingStatus): Promise<IbPendingRow[]>
  /** Null for a row of another run. */
  get(runId: number, id: number): Promise<IbPendingRow | null>
  /**
   * One transaction; the new ids in the order given, none (and nothing written) for an empty list and no reads. The reads of the intake are written in it:
   * `reads.ofRows[i]` linked to the i-th row, `reads.others` as they are; a read that fails leaves no row.
   */
  insertMany(rows: NewIbPending[], reads?: IntakeReads): Promise<number[]>
  /** Only a row of this run that is still pending; false (nothing written) otherwise. */
  update(runId: number, id: number, patch: IbPendingPatch): Promise<boolean>
  /**
   * One transaction: the row goes from pending to confirmed, the fill is stored, the decision of its read is written (`record.decision`, none for a row
   * with no read), for `record.keepCaptureId` the capture's image is flagged kept and, for `closing`, the closing record of an accepted cycle end is
   * written. The fill id; null, with nothing written, when the row is not a pending row of this run. A fill or a decision that carries another
   * run's id throws before anything is written. Nothing is written when any step fails.
   */
  confirm(runId: number, id: number, fill: NewIbFill, extra: { record: DecisionRecord; closing?: IbClosing }): Promise<number | null>
  /**
   * One transaction: every row goes from pending to confirmed, its fill is stored and its decision written (none for a row with no read), in the
   * order given. The fill ids in that order; null, with nothing written, when any row is not a pending row of this run. A fill or a decision that
   * carries another run's id throws before anything is written. Never keeps an image.
   */
  confirmMany(runId: number, items: { id: number; fill: NewIbFill; decision: NewVisionDecision | null }[], closing?: IbClosing): Promise<number[] | null>
  /**
   * One transaction: delete `deleteIds`, insert the `confirm` fills in the order given, flip the `confirm` and `clear` rows from pending to confirmed with
   * their records (a `clear` row stores no fill), write `closing`. The new fill ids in the order given; null, with nothing written, when a row is not a
   * pending row of this run or a fill to delete is gone. A fill or a decision that carries another run's id throws before anything is written.
   */
  writeDay(
    runId: number,
    w: { deleteIds: number[]; confirm: { id: number; fill: NewIbFill; record: DecisionRecord }[]; clear: { id: number; record: DecisionRecord }[] },
    closing?: IbClosing,
  ): Promise<number[] | null>
  /** Only a row of this run that is still pending: it is rejected, its decision written and, for `record.keepCaptureId`, the image flagged kept, in one transaction. */
  reject(runId: number, id: number, extra: { record: DecisionRecord }): Promise<boolean>
  countPending(runId: number): Promise<number>
  hasPendingForCapture(captureId: number): Promise<boolean>
  /** A row of the capture in any status. */
  hasAnyForCapture(captureId: number): Promise<boolean>
}
