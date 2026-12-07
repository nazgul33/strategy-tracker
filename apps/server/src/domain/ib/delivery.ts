import type { ISODate } from '@st/core'
import type { NoticeResult } from '../../wire/broadcast'
import type { IbDayLogRepo, IbDelivery } from './repo-types'
import { MESSAGE_KINDS } from './sent-orders'

/** 'web' with no allowed chat; else 'telegram' when at least one chat got every part, 'none' otherwise. */
export function deliveryOf(allowedChats: number, res: Pick<NoticeResult, 'delivered'>): IbDelivery {
  if (allowedChats === 0) return 'web'
  return res.delivered > 0 ? 'telegram' : 'none'
}

/**
 * How the day's orders message stands: the newest `MESSAGE_KINDS` row of `day` (a provisional row included) read for its delivery.
 * `undelivered`: that row's delivery is `none`; `retry`: it is also a `morning` or `resend` row, whose orders the passes send again
 * (a provisional row is never retried: the 04:30 `morning` row supersedes it). The one reader of the rule.
 */
export async function dayDelivery(
  repo: Pick<IbDayLogRepo, 'latestForDate'>, runId: number, day: ISODate,
): Promise<{ undelivered: boolean; retry: boolean }> {
  const row = await repo.latestForDate(runId, day, MESSAGE_KINDS)
  const undelivered = row !== null && row.delivery === 'none'
  return { undelivered, retry: undelivered && row.kind !== 'provisional' }
}
