import type { ISODate } from '@st/core'
import { splitBand, type IbMorning } from '@st/strategies/infinite-buying'
import type { IbParts } from './load'
import type { IbCorrectionRow, IbRefPriceRow } from './repo-types'
import { isSplitAnswerOn } from './splits'

/** The correction kinds that answer a split; a `cash` correction does not. */
const ANSWER_KINDS: ReadonlySet<IbCorrectionRow['kind']> = new Set(['split', 'manual', 'none'])

export type StoredClose = { tradeDate: string; close: bigint }

export const closeOn = (closes: readonly StoredClose[], date: ISODate): bigint | null => closes.find((c) => c.tradeDate === date)?.close ?? null

/**
 * The split check (§11.3): the closes of `prev2` and `prev` fall in a split band, or neither is stored while an older close is.
 * The second trigger counts only on a `retry` or `final` pass (`late`): an `early` pass skips the day as `no-data`, as the close may still arrive.
 * An answer (a split, manual or no-split correction) dated `prev` or later covers the pair, so one answer is never asked for twice.
 * A split recorded for the ticker (`recorded`) and dated after `prev2`, up to `prev`, explains the pair, so it is not suspected again.
 * One dated later (today's) does not: it lies after both closes.
 * Two missing closes raise the hold only from the 07:00 `retry` pass on: an `early` pass skips such a run as `no-data` (held until sent),
 * and a close that arrives at 05:00 or 06:00 should not have held it. A split on its own morning is caught by `splitJumpOf` as soon as a
 * pre-market price is stored.
 */
export function splitSuspected(i: {
  closes: readonly StoredClose[]; corrections: readonly IbCorrectionRow[]; recorded: readonly { effectiveOn: string }[]; prev: ISODate; prev2: ISODate; late: boolean
}): boolean {
  if (i.corrections.some((c) => ANSWER_KINDS.has(c.kind) && c.effectiveOn >= i.prev)) return false
  if (i.recorded.some((s) => s.effectiveOn > i.prev2 && s.effectiveOn <= i.prev)) return false
  const before = closeOn(i.closes, i.prev2)
  const last = closeOn(i.closes, i.prev)
  if (before !== null && last !== null) return splitBand(before, last) !== null
  if (before === null && last === null) return i.late && i.closes.some((c) => c.tradeDate < i.prev2)
  return false
}

/**
 * A split on its own morning (decision 5): the plan's day is today, the day's stored reference is a pre-market price, and it lies in a split
 * band against the morning's last close (read through the recorded splits and the run's answers, so a split recorded for today agrees with
 * the price); the run has no non-cash correction dated that day and holds shares on the morning (assumed fills counted). Null otherwise.
 */
export function splitJumpOf(
  parts: Pick<IbParts, 'corrections'>, storedRef: IbRefPriceRow | null, morning: IbMorning, date: ISODate, today: ISODate,
): { ratioNum: number; ratioDen: number; lastClose: bigint; price: bigint } | null {
  if (date !== today || storedRef === null || storedRef.source !== 'premarket') return null
  const { lastClose } = morning
  if (lastClose === null || lastClose <= 0n || morning.books.shares <= 0) return null
  if (parts.corrections.some((c) => isSplitAnswerOn(c, date))) return null
  const band = splitBand(lastClose, storedRef.price)
  return band === null ? null : { ...band, lastClose, price: storedRef.price }
}
