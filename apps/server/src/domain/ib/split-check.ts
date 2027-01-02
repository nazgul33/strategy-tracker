import type { ISODate } from '@st/core'
import type { IbCorrectionRow } from './repo-types'

/** The correction kinds that answer a split; a `cash` correction does not. */
const ANSWER_KINDS: ReadonlySet<IbCorrectionRow['kind']> = new Set(['split', 'manual', 'none'])

export type StoredClose = { tradeDate: string; close: bigint }

export const closeOn = (closes: readonly StoredClose[], date: ISODate): bigint | null => closes.find((c) => c.tradeDate === date)?.close ?? null

/**
 * The missing closes only IB checks (§11.3): neither the close of `prev2` nor that of `prev` is stored while an older one is. It counts only on a
 * `retry` or `final` pass (`late`): an `early` pass skips the day as `no-data`, as the close may still arrive. An answer (a split, manual or
 * no-split correction) dated `prev` or later covers it, so one answer is never asked for twice. Closes that look like a split are the jump
 * test's (`jumpOn`).
 */
export function closesMissing(i: {
  closes: readonly StoredClose[]; corrections: readonly IbCorrectionRow[]; prev: ISODate; prev2: ISODate; late: boolean
}): boolean {
  if (!i.late || i.corrections.some((c) => ANSWER_KINDS.has(c.kind) && c.effectiveOn >= i.prev)) return false
  return closeOn(i.closes, i.prev) === null && closeOn(i.closes, i.prev2) === null && i.closes.some((c) => c.tradeDate < i.prev2)
}
