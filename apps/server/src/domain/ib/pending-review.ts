import type { IbPendingRow, NewIbFill, NewIbVisionReview } from './repo-types'

type EditedInput = Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'detectedSide' | 'detectedShares' | 'detectedPrice' | 'detectedFee' | 'detectedFilledOn' | 'detectedAt'>

/**
 * Whether the owner changed something from the values the row started with. A row from before the snapshot (`detectedAt` null) never counts,
 * and neither does a row that arrived without a date and keeps the day the intake gave it. The fee is compared as it stands: a fee that was
 * read and is cleared, or was not read and is typed, is an edit.
 */
export function isIbEdited(row: EditedInput): boolean {
  if (row.detectedAt === null) return false
  return row.side !== row.detectedSide
    || row.shares !== row.detectedShares
    || row.price !== row.detectedPrice
    || row.filledOn !== row.detectedFilledOn
    || row.fee !== row.detectedFee
}

/**
 * What a decision freezes about a waiting row: the values read (the row's `detected*`; the date only when the screenshot had one) and the values
 * booked (`fill`: the final fee is the booked one, the automatic fee included; null for a reject). A row from before the snapshot has no read values.
 * `feeOverridden`: the owner typed or cleared the fee of a row whose fee was read, or typed one where none was, and confirmed it.
 */
export function reviewOf(
  row: IbPendingRow, ticker: string, outcome: 'confirmed' | 'rejected',
  fill: Pick<NewIbFill, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'> | null,
): NewIbVisionReview {
  const read = row.detectedAt !== null
  return {
    runId: row.runId, captureId: row.captureId, pendingFillId: row.id, ticker, outcome,
    detectedSide: read ? row.detectedSide : null, detectedShares: read ? row.detectedShares : null, detectedPrice: read ? row.detectedPrice : null,
    detectedFilledOn: read && row.dateRead ? row.detectedFilledOn : null, detectedFee: read ? row.detectedFee : null,
    finalSide: fill?.side ?? null, finalShares: fill?.shares ?? null, finalPrice: fill?.price ?? null, finalFilledOn: fill?.filledOn ?? null, finalFee: fill?.fee ?? null,
    edited: isIbEdited(row),
    feeOverridden: outcome === 'confirmed' && read && row.fee !== row.detectedFee,
  }
}
