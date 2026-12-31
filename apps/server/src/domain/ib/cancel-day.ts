import { nextTradingDay, type ISODate } from '@st/calendar'
import { withRunLock } from '../run-lock'
import { takeSendTurn, type SendTurn } from '../send-turns'
import { guardPending } from './fix-day'
import { isDayHoldOf } from './load'
import type { IbCancelBy, IbRepos } from './repo-types'

type IbCancelRepos = Pick<IbRepos, 'ibDayCancelRepo' | 'ibDayPlanRepo' | 'ibDayLogRepo' | 'ibHoldRepo'>

/** A logged cancel: its `cancelled` row, the day and the send turn of its message. */
export interface IbCancelLogged { logId: number; day: ISODate; turn: SendTurn }

/**
 * Call under the run lock. Voids the orders sent for `day`: writes the day's cancel mark with its cause, a `cancelled` log row whose delivery
 * is `pending`, and the day hold unless there is one. Null, and nothing written, when the day has no fixed part or has its mark already.
 * The row carries the state of the day's newest part, so that it stands in that part's cycle, and no orders. The parts are not touched.
 * The answer carries the message's send turn: the sender waits for it after the lock and marks it done in a `finally`.
 */
export async function markCancelledLocked(repos: IbCancelRepos, runId: number, day: ISODate, by: IbCancelBy): Promise<IbCancelLogged | null> {
  const newest = (await repos.ibDayPlanRepo.full(runId, day)).sort((a, b) => a.fixedAt - b.fixedAt || a.id - b.id).at(-1)
  if (newest === undefined || !(await repos.ibDayCancelRepo.put(runId, day, by))) return null
  const logId = await repos.ibDayLogRepo.insert({
    runId, tradeDate: day, kind: 'cancelled', stateJson: newest.stateJson, explainJson: '[]', ordersJson: '[]',
    engineVersion: newest.engineVersion, parts: null, delivery: 'pending',
  })
  return guardPending(repos, logId, async () => {
    if (!(await repos.ibHoldRepo.listForRun(runId)).some((h) => isDayHoldOf(h, day))) {
      await repos.ibHoldRepo.insert({ runId, fromDate: day, toDate: nextTradingDay(day), reason: 'no-data' })
    }
    return { logId, day, turn: takeSendTurn(repos.ibDayLogRepo, runId) }
  })
}

/** `markCancelledLocked` under the run lock it takes. */
export function markCancelled(repos: IbCancelRepos, runId: number, day: ISODate, by: IbCancelBy): Promise<IbCancelLogged | null> {
  return withRunLock(runId, () => markCancelledLocked(repos, runId, day, by))
}

/** False only while the day's newest `cancelled` row reached no chat: the passes send the cancel message again. */
export async function cancelToldOf(repos: Pick<IbRepos, 'ibDayLogRepo'>, runId: number, day: ISODate): Promise<boolean> {
  const row = await repos.ibDayLogRepo.latestForDate(runId, day, ['cancelled'])
  return row === null || row.delivery !== 'none'
}
