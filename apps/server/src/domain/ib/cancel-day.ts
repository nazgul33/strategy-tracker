import { nextTradingDay, type ISODate } from '@st/calendar'
import { withRunLock } from '../run-lock'
import { takeSendTurn, type SendTurn } from '../send-turns'
import { storedDaysOf } from './day-plan'
import type { IbCancelBy, IbHoldEvidence, IbRepos } from './repo-types'

type IbCancelRepos = Pick<IbRepos, 'ibDayCancelRepo' | 'ibDayPlanRepo' | 'ibDayLogRepo'>

/** A logged cancel: its `cancelled` row, the day and the send turn of its message; no turn when the day was fixed with no orders: nothing is sent. */
export interface IbCancelLogged { logId: number; day: ISODate; turn: SendTurn | null }

/**
 * Call under the run lock. Voids the orders sent for `day` in one write (`ibDayCancelRepo.cancel`): the day's cancel mark with its cause, a
 * `cancelled` log row and the day hold. With `pause` the run is paused `split-suspected` in the same write, also when nothing is fixed.
 * The row carries the state of the day's newest part, so that it stands in that part's cycle, and no orders. Its delivery is `pending`, or
 * null for a day fixed with no orders: there is nothing to cancel at the broker. The parts are not touched.
 * Null when no row was written: nothing is fixed, or the day has its mark and row already.
 * The answer carries the message's send turn: the sender waits for it after the lock and marks it done in a `finally`.
 */
export async function markCancelledLocked(
  repos: IbCancelRepos, runId: number, day: ISODate, by: IbCancelBy, pause?: IbHoldEvidence,
): Promise<IbCancelLogged | null> {
  const parts = await repos.ibDayPlanRepo.full(runId, day)
  const newest = [...parts].sort((a, b) => a.fixedAt - b.fixedAt || a.id - b.id).at(-1)
  const tell = storedDaysOf(parts)[0]?.orders?.length !== 0
  const logId = await repos.ibDayCancelRepo.cancel({
    runId, tradeDate: day, by, dayHoldTo: nextTradingDay(day), ...(pause === undefined ? {} : { pause }),
    row: newest === undefined ? null : {
      runId, tradeDate: day, kind: 'cancelled', stateJson: newest.stateJson, explainJson: '[]', ordersJson: '[]',
      engineVersion: newest.engineVersion, parts: null, delivery: tell ? 'pending' : null,
    },
  })
  return logId === null ? null : { logId, day, turn: tell ? takeSendTurn(repos.ibDayLogRepo, runId) : null }
}

/** `markCancelledLocked` under the run lock it takes. */
export function markCancelled(repos: IbCancelRepos, runId: number, day: ISODate, by: IbCancelBy): Promise<IbCancelLogged | null> {
  return withRunLock(runId, () => markCancelledLocked(repos, runId, day, by))
}

/**
 * For a marked day: true once its newest `cancelled` row is told or needs no message. False with no row, and with one that reached no chat:
 * the passes send the cancel message.
 */
export async function cancelToldOf(repos: Pick<IbRepos, 'ibDayLogRepo'>, runId: number, day: ISODate): Promise<boolean> {
  const row = await repos.ibDayLogRepo.latestForDate(runId, day, ['cancelled'])
  return row !== null && row.delivery !== 'none'
}
