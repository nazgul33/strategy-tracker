import type { ISODate } from '@st/core'
import type { IbParts } from './load'
import type { IbDayNoticeRepo } from './repo-types-day'
import { splitAnswerOn } from './splits'

/** The price that did not fit the split the run counts, and the one its list came on. */
export interface IbLatePrice { before: bigint; after: bigint }

/**
 * What a list of `day` made on `price` says of why it came late: he was told of another price that did not fit (the `old-price` mark), and the
 * run still counts a split of that day. Undefined for an ordinary list.
 */
export async function latePrice(
  repos: { ibDayNoticeRepo: Pick<IbDayNoticeRepo, 'get'> }, runId: number, day: ISODate, price: bigint,
  parts: Pick<IbParts, 'priceSplits' | 'corrections'>,
): Promise<IbLatePrice | undefined> {
  const before = (await repos.ibDayNoticeRepo.get(runId, day, 'old-price'))?.price
  const counted = parts.priceSplits.some((s) => s.effectiveOn === day) && splitAnswerOn(parts.corrections, day)?.kind !== 'none'
  return before != null && before !== price && counted ? { before, after: price } : undefined
}
