import type { ISODate } from '@st/core'
import type { IntakeReads } from '../vision-records-types'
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
  /** What the intake wrote, frozen at insert (`insertMany` copies the row's own values) and never edited; all null on a row from before they existed. */
  detectedSide: 'buy' | 'sell' | null; detectedShares: number | null; detectedPrice: bigint | null; detectedFee: number | null
  detectedFilledOn: ISODate | null
  /** The database's clock at insert; null marks a row from before the snapshot, which is never edited. */
  detectedAt: string | null
}
export type NewIbPending = Omit<IbPendingRow, 'id' | 'status' | 'createdAt' | 'orderKind' | 'detectedSide' | 'detectedShares' | 'detectedPrice' | 'detectedFee' | 'detectedFilledOn' | 'detectedAt'>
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
   * One transaction: the row goes from pending to confirmed, the fill is stored, the frozen record is written, for `keep` the capture's image
   * is flagged kept and, for `closing`, the closing record of an accepted cycle end is written. The fill id; null, with nothing written, when the row is not a pending row of this run. A fill that carries another run's id,
   * or a record that is not this row's, throws before anything is written. Nothing is written when any step fails.
   */
  confirm(runId: number, id: number, fill: NewIbFill, extra: { review: NewIbVisionReview; keep: boolean; closing?: IbClosing }): Promise<number | null>
  /**
   * One transaction: every row goes from pending to confirmed, its fill is stored and its record written, in the order given. The fill ids in that
   * order; null, with nothing written, when any row is not a pending row of this run. A fill that carries another run's id, or a record that is not
   * its row's, throws before anything is written. Never keeps an image.
   */
  confirmMany(runId: number, items: { id: number; fill: NewIbFill; review: NewIbVisionReview }[], closing?: IbClosing): Promise<number[] | null>
  /** Only a row of this run that is still pending: it is rejected, its record written and, for `keep`, the image flagged kept, in one transaction. */
  reject(runId: number, id: number, extra: { review: NewIbVisionReview; keep: boolean }): Promise<boolean>
  countPending(runId: number): Promise<number>
  hasPendingForCapture(captureId: number): Promise<boolean>
  /** A row of the capture in any status. */
  hasAnyForCapture(captureId: number): Promise<boolean>
}

/** What a decision froze: the values read from the screenshot, the values booked (null for a reject) and whether the owner changed something. */
export interface NewIbVisionReview {
  runId: number; captureId: number; pendingFillId: number; ticker: string; outcome: 'confirmed' | 'rejected'
  detectedSide: 'buy' | 'sell' | null; detectedShares: number | null; detectedPrice: bigint | null; detectedFilledOn: ISODate | null; detectedFee: number | null
  finalSide: 'buy' | 'sell' | null; finalShares: number | null; finalPrice: bigint | null; finalFilledOn: ISODate | null; finalFee: number | null
  edited: boolean
  feeOverridden: boolean
}
export type IbVisionReviewRow = NewIbVisionReview & { id: number; createdAt: string }
export interface IbVisionReviewRepo {
  /** Ascending id. */
  listForCaptures(captureIds: number[]): Promise<IbVisionReviewRow[]>
  deleteFor(captureId: number): Promise<void>
  /** One transaction: false, nothing deleted, unless the capture is kept and has an IB record; otherwise the image and those records go. */
  discard(captureId: number): Promise<boolean>
}
