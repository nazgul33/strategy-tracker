import type { ISODate } from '@st/core'
import type { IbDayLogRepo, IbDelivery } from './repo-types'
import { SENT_KINDS } from './sent-orders'

/**
 * How the day's orders message stands: the newest `SENT_KINDS` row of `day` read for its delivery.
 * `undelivered`: that row's delivery is `none`; `retry`: the passes send the day's stored orders again. The one reader of the rule.
 */
export async function dayDelivery(
  repo: Pick<IbDayLogRepo, 'latestForDate'>, runId: number, day: ISODate,
): Promise<{ undelivered: boolean; retry: boolean }> {
  const row = await repo.latestForDate(runId, day, SENT_KINDS)
  const undelivered = row !== null && row.delivery === 'none'
  return { undelivered, retry: undelivered }
}
