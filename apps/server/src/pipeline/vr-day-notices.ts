import type { ISODate } from '@st/calendar'
import { VR_CYCLE_DAYS, addDays } from '@st/strategies/value-rebalancing'
import type { VrCycleView } from '@st/telegram/vr'
import { withRunLock } from '../domain/run-lock'
import type { DayRepoSurface } from '../domain/repo-types'
import type { VrCycleRow, VrDayNoticeKind } from '../domain/vr/repo-types'
import type { DayDeps } from './day'
import { notifyDay } from './notify'
import type { NoticeText } from '../wire/broadcast'

/**
 * Sends a VR morning notice once per (run, day, kind): nothing goes out when the day's row is there. The row is the claim: under the run's
 * lock the check and the put run together, so two morning runs at once send it once; the lock is let go before the send, which can be slow.
 * A send that recorded nothing (no copy of the notice exists) drops the row, so the next run tries again. `force` sends whatever the row says
 * (the cycle message again after a split stop) and puts the row only when a copy was recorded. Call it outside any
 * section locked on the same run. Answers whether a copy of the notice was recorded now.
 */
export async function sendVrNoticeOnce(
  deps: DayDeps, runId: number, day: ISODate, kind: VrDayNoticeKind, text: NoticeText, force = false,
): Promise<boolean> {
  const notices = deps.repos.vrDayNoticeRepo
  if (!force) {
    const claimed = await withRunLock(runId, async () => {
      if (await notices.has(runId, day, kind)) return false
      await notices.put(runId, day, kind)
      return true
    })
    if (!claimed) return false
  }
  let recorded = 0
  try {
    recorded = (await notifyDay(deps, runId, text, kind)).recorded
  } catch (e) {
    if (!force) await dropClaim(deps, runId, day, kind)
    throw e
  }
  if (force) {
    // The notice is out: a row that cannot be written is logged, never thrown over that.
    if (recorded > 0) {
      await notices.put(runId, day, kind).catch((e) => console.error('vr day notice: recording a sent notice failed:', { runId, day, kind }, String(e)))
    }
  } else if (recorded === 0) {
    await dropClaim(deps, runId, day, kind)
  }
  return recorded > 0
}

// A claim that cannot be dropped stays and the notice is not sent again that day: logged, never thrown over the notice's own outcome.
async function dropClaim(deps: DayDeps, runId: number, day: ISODate, kind: VrDayNoticeKind): Promise<void> {
  try {
    await deps.repos.vrDayNoticeRepo.drop(runId, day, kind)
  } catch (e) {
    console.error('vr day notice: dropping the claim of an unrecorded notice failed:', { runId, day, kind }, String(e))
  }
}

/**
 * How a cycle's schedule differs from the plain 14-day step, for its message: a cycle that started after its scheduled start is short (the
 * next one is due on the anchored day), and one whose scheduled start moved past the previous cycle's next step restarted the anchor.
 */
export function scheduleOf(cycle: VrCycleRow, previous: VrCycleRow | null): VrCycleView['schedule'] {
  const nextDueOn = addDays(cycle.scheduledStart, VR_CYCLE_DAYS)
  if (cycle.startDate > cycle.scheduledStart) return { kind: 'short', nextDueOn }
  if (previous !== null && cycle.scheduledStart > addDays(previous.scheduledStart, VR_CYCLE_DAYS)) return { kind: 'reanchored', nextDueOn }
  return null
}

/** `scheduleOf` for a stored cycle, with the previous cycle read from the run's cycles. */
export async function storedScheduleOf(repos: DayRepoSurface, cycle: VrCycleRow): Promise<VrCycleView['schedule']> {
  if (cycle.seq <= 1) return scheduleOf(cycle, null)
  const all = await repos.vrCycleRepo.listForRun(cycle.runId)
  return scheduleOf(cycle, all.find((c) => c.seq === cycle.seq - 1) ?? null)
}
