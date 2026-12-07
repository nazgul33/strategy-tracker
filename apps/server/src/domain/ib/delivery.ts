import type { ISODate } from '@st/core'
import type { IbDayLogRepo, IbDelivery } from './repo-types'
import { MESSAGE_KINDS } from './sent-orders'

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

/** Whether the newest orders message of the day is a provisional row (sent before 04:30 and never confirmed). */
export async function provisionalOnly(repo: Pick<IbDayLogRepo, 'latestForDate'>, runId: number, date: ISODate): Promise<boolean> {
  return (await repo.latestForDate(runId, date, MESSAGE_KINDS))?.kind === 'provisional'
}
