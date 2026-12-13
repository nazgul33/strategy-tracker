import { decisionOf, isEditedRead } from '../vision-records'
import type { CaptureReadRow, DecisionRecord, NewVisionDecision } from '../vision-records-types'
import type { IbPendingRow, NewIbFill } from './repo-types'

type RowValues = Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>

/**
 * Whether the owner changed something from the values the row started with (`isEditedRead` of the row's read against its values as they stand).
 * A row with no read (one from before reads were recorded) never counts, and a row that arrived without a date never counts its date (the read has none, so neither the intake's day nor a date
 * typed over it is an edit). The fee is compared as it stands: a fee that was read and is cleared, or was not read and is typed, is an edit.
 */
export function isIbEdited(read: CaptureReadRow | undefined, row: RowValues): boolean {
  if (read === undefined) return false
  return isEditedRead(read, { side: row.side, shares: row.shares, price: row.price, filledOn: row.filledOn, fee: row.fee, orderPrice: read.orderPrice }, row.fee !== read.fee)
}

type Booked = Pick<NewIbFill, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>

/**
 * The decision of a waiting row's read (none for a row with no read) with the values booked (`fill`: the final fee is the booked one, the automatic
 * fee included; null for a reject). `feeOverridden`: the owner typed or cleared the fee of a row whose fee was read, or typed one where none was.
 */
export function decisionOfRow(read: CaptureReadRow | undefined, row: IbPendingRow, outcome: 'confirmed' | 'rejected', fill: Booked | null): NewVisionDecision | null {
  if (read === undefined) return null
  const final = fill === null ? null : { side: fill.side, shares: fill.shares, price: fill.price, filledOn: fill.filledOn, fee: fill.fee }
  return decisionOf(read, row.runId, outcome, final, row.fee !== read.fee)
}

/** What a decision writes next to the row's flip: its decision and, when asked, the capture whose image is kept. */
export function recordOf(read: CaptureReadRow | undefined, row: IbPendingRow, outcome: 'confirmed' | 'rejected', fill: Booked | null, keep: boolean): DecisionRecord {
  return { decision: decisionOfRow(read, row, outcome, fill), keepCaptureId: keep ? row.captureId : null }
}
