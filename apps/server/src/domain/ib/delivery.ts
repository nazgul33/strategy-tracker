import type { ISODate } from '@st/core'
import type { IbRepos } from './repo-types'
import { SENT_KINDS } from './sent-orders'

/**
 * How the day's orders message stands: the newest `SENT_KINDS` row of `day` read for its delivery.
 * `undelivered`: that row's delivery is `none`; `retry`: the passes send the day's stored orders again. Both false for a day with a cancel mark:
 * its orders are void, delivered or not. The one reader of the rule.
 */
export async function dayDelivery(
  repos: Pick<IbRepos, 'ibDayLogRepo' | 'ibDayCancelRepo'>, runId: number, day: ISODate,
): Promise<{ undelivered: boolean; retry: boolean }> {
  if ((await repos.ibDayCancelRepo.get(runId, day)) !== null) return { undelivered: false, retry: false }
  const row = await repos.ibDayLogRepo.latestForDate(runId, day, SENT_KINDS)
  const undelivered = row !== null && row.delivery === 'none'
  return { undelivered, retry: undelivered }
}
