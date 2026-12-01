import type { IbPendingRow } from './repo-types'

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
