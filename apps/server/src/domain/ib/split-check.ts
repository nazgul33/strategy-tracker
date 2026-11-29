import type { ISODate } from '@st/core'
import { splitBand } from '@st/strategies/infinite-buying'
import type { IbCorrectionRow } from './repo-types'

export type StoredClose = { tradeDate: string; close: bigint }

export const closeOn = (closes: readonly StoredClose[], date: ISODate): bigint | null => closes.find((c) => c.tradeDate === date)?.close ?? null

/**
 * The split check (§11.3): the closes of `prev2` and `prev` fall in a split band, or neither is stored while an older close is.
 * The second trigger counts only on the last pass (`last`): an earlier pass retries, as the close may still arrive.
 * An answer (a split, manual or no-split correction) dated `prev` or later covers the pair, so one answer is never asked for twice.
 * A split recorded for the ticker (`recorded`) and dated after `prev2`, up to `prev`, explains the pair, so it is not suspected again.
 * One dated later (today's) does not: it lies after both closes.
 */
export function splitSuspected(i: {
  closes: readonly StoredClose[]; corrections: readonly IbCorrectionRow[]; recorded: readonly { effectiveOn: string }[]; prev: ISODate; prev2: ISODate; last: boolean
}): boolean {
  if (i.corrections.some((c) => c.kind !== 'cash' && c.effectiveOn >= i.prev)) return false
  if (i.recorded.some((s) => s.effectiveOn > i.prev2 && s.effectiveOn <= i.prev)) return false
  const before = closeOn(i.closes, i.prev2)
  const last = closeOn(i.closes, i.prev)
  if (before !== null && last !== null) return splitBand(before, last) !== null
  if (before === null && last === null) return i.last && i.closes.some((c) => c.tradeDate < i.prev2)
  return false
}
