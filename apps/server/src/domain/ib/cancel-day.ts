import { nextTradingDay, type ISODate } from '@st/calendar'
import { utcStampDate } from '../../db/utc-stamp'
import { withRunLock } from '../run-lock'
import type { SplitEventWrite } from '../run-split-types'
import { takeSendTurn, type SendTurn } from '../send-turns'
import { storedDaysOf } from './day-plan'
import type { IbCancelBy, IbCancelWrite, IbDayLogRow, IbRepos } from './repo-types'

type IbCancelRepos = Pick<IbRepos, 'ibDayCancelRepo' | 'ibDayPlanRepo' | 'ibDayLogRepo' | 'ibDayNoticeRepo'>

/** A logged cancel: its `cancelled` row, the day and the send turn of its message; no turn when the day was fixed with no orders: nothing is sent. */
export interface IbCancelLogged { logId: number; day: ISODate; turn: SendTurn | null }

/**
 * Call under the run lock. Voids the orders sent for `day` in one write (`ibDayCancelRepo.cancel`): the day's cancel mark with its cause, a
 * `cancelled` log row and the day hold. With `pause` the run is paused in the same write (`IbCancelWrite.pause`), also when nothing is fixed;
 * with `also.event` a split event is written in it instead (`IbCancelWrite.event`), also when nothing is fixed.
 * The row carries the state of the day's newest part, so that it stands in that part's cycle, and no orders. Its delivery is `pending`, or
 * null for a day fixed with no orders: there is nothing to cancel at the broker. The parts are not touched.
 * Null when no row was written: nothing is fixed, or the day has its mark and row already.
 * The answer carries the message's send turn: the sender waits for it after the lock and marks it done in a `finally`.
 */
export async function markCancelledLocked(
  repos: IbCancelRepos, runId: number, day: ISODate, by: IbCancelBy, pause?: IbCancelWrite['pause'], also: { event?: SplitEventWrite } = {},
): Promise<IbCancelLogged | null> {
  const parts = await repos.ibDayPlanRepo.full(runId, day)
  const newest = [...parts].sort((a, b) => a.fixedAt - b.fixedAt || a.id - b.id).at(-1)
  const tell = storedDaysOf(parts)[0]?.orders?.length !== 0
  const logId = await repos.ibDayCancelRepo.cancel({
    runId, tradeDate: day, by, dayHoldTo: nextTradingDay(day), ...(pause === undefined ? {} : { pause }), ...also,
    row: newest === undefined ? null : {
      runId, tradeDate: day, kind: 'cancelled', stateJson: newest.stateJson, explainJson: '[]', ordersJson: '[]',
      engineVersion: newest.engineVersion, parts: null, delivery: tell ? 'pending' : null,
    },
  })
  if (logId === null) return null
  // A list of the day has gone out since he was told why none came: a further one says only what to cancel (`latePrice`).
  if (newest !== undefined) await repos.ibDayNoticeRepo.remove(runId, day, 'old-price')
  return { logId, day, turn: tell ? takeSendTurn(repos.ibDayLogRepo, runId) : null }
}

/** `markCancelledLocked` under the run lock it takes. */
export function markCancelled(repos: IbCancelRepos, runId: number, day: ISODate, by: IbCancelBy): Promise<IbCancelLogged | null> {
  return withRunLock(runId, () => markCancelledLocked(repos, runId, day, by))
}

/** How long a `cancelled` row may stay `pending` before its message counts as not told: well above `SEND_TURN_WAIT_MS`. */
export const CANCEL_PENDING_STALE_SECONDS = 600

// When this process last claimed a row to send it again. The row keeps the moment it was written, so a claimed old row would look stale at once.
const claimedAt = new WeakMap<object, Map<number, number>>()

type IbCancelRow = Pick<IbDayLogRow, 'id' | 'delivery' | 'createdAt'>

/**
 * Whether a `cancelled` row's message has to be sent again at `now` (epoch seconds): it reached no chat, or its row is still `pending` more
 * than `CANCEL_PENDING_STALE_SECONDS` after the later of its writing and its last claim, so no send is on its way any more.
 */
export function cancelUntold(repos: Pick<IbRepos, 'ibDayLogRepo'>, row: IbCancelRow, now: number): boolean {
  if (row.delivery === 'none') return true
  if (row.delivery !== 'pending') return false
  const since = Math.max(utcStampDate(row.createdAt).getTime() / 1000, claimedAt.get(repos.ibDayLogRepo)?.get(row.id) ?? 0)
  return now - since > CANCEL_PENDING_STALE_SECONDS
}

/** Call under the run lock: the row is `pending` and claimed at `now`, so that no other pass sends it meanwhile. */
export async function claimCancelLocked(repos: Pick<IbRepos, 'ibDayLogRepo'>, logId: number, now: number): Promise<void> {
  await repos.ibDayLogRepo.setDelivery(logId, 'pending')
  const mine = claimedAt.get(repos.ibDayLogRepo) ?? new Map<number, number>()
  claimedAt.set(repos.ibDayLogRepo, mine.set(logId, now))
}

/**
 * For a marked day: true once its newest `cancelled` row is told, needs no message or is being sent. False with no row, and with one whose
 * message is not told (`cancelUntold`): the passes send it.
 */
export async function cancelToldOf(repos: Pick<IbRepos, 'ibDayLogRepo'>, runId: number, day: ISODate, now: number): Promise<boolean> {
  const row = await repos.ibDayLogRepo.latestForDate(runId, day, ['cancelled'])
  return row !== null && !cancelUntold(repos, row, now)
}
