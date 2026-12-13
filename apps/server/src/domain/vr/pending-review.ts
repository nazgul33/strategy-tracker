import { decisionOf, isEditedRead } from '../vision-records'
import type { CaptureReadRow, DecisionRecord, NewVisionDecision } from '../vision-records-types'
import { knownOrderPrice } from './capture-match'
import type { NewVrFill, VrPendingRow } from './repo-types'

type RowValues = Pick<VrPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderPrice'>

/**
 * The order price a waiting row stands for: the read's own (a market order's 0 included) while the row still has the order price the read gave it, else
 * the one the owner set on the row.
 */
const orderPriceOf = (read: CaptureReadRow, row: Pick<VrPendingRow, 'orderPrice'>): bigint | null =>
  row.orderPrice === knownOrderPrice(read.orderPrice) ? read.orderPrice : row.orderPrice

/**
 * Whether the owner changed something from the values the row started with (`isEditedRead` of the row's read against its values as they stand). A row
 * with no read never counts; a row that arrived without a date never counts its date; the fee is compared as it stands (a fee read and cleared, or not
 * read and typed, is an edit).
 */
export function isVrEdited(read: CaptureReadRow | undefined, row: RowValues): boolean {
  if (read === undefined) return false
  return isEditedRead(read, { side: row.side, shares: row.shares, price: row.price, filledOn: row.filledOn, fee: row.fee, orderPrice: orderPriceOf(read, row) }, row.fee !== read.fee)
}

type Booked = Pick<NewVrFill, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>

/**
 * The decision of a waiting row's read (none for a row with no read), with the values booked (`fill`: the final fee is the booked one, the automatic
 * fee included; null for a reject). `feeOverridden`: the owner typed or cleared the fee of a row whose fee was read, or typed one where none was.
 */
export function vrDecisionOf(read: CaptureReadRow | undefined, row: VrPendingRow, outcome: 'confirmed' | 'rejected', fill: Booked | null): NewVisionDecision | null {
  if (read === undefined) return null
  const final = fill === null ? null : { side: fill.side, shares: fill.shares, price: fill.price, filledOn: fill.filledOn, fee: fill.fee }
  const d = decisionOf(read, row.runId, outcome, final, row.fee !== read.fee)
  return d.final === null ? d : { ...d, final: { ...d.final, orderPrice: orderPriceOf(read, row) } }
}

/** What a decision writes next to the row's flip: its decision and, when asked, the capture whose image is kept. */
export function vrRecordOf(read: CaptureReadRow | undefined, row: VrPendingRow, outcome: 'confirmed' | 'rejected', fill: Booked | null, keep: boolean): DecisionRecord {
  return { decision: vrDecisionOf(read, row, outcome, fill), keepCaptureId: keep ? row.captureId : null }
}
