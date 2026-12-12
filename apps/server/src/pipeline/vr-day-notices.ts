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
 * Sends a VR morning notice once per (run, day, kind): nothing goes out when the day's row is there, and the row is put only when the notice
 * was recorded (a notice that could not be recorded is tried again by the next run). The check, the send and the put run under the run's
 * lock, so two morning runs at once send it once; call it outside any section locked on the same run. `force` sends whatever the row says
 * (the cycle message again after a split answer, whose ladder changed). Answers whether the notice was sent.
 */
export async function sendVrNoticeOnce(
  deps: DayDeps, runId: number, day: ISODate, kind: VrDayNoticeKind, text: NoticeText, force = false,
): Promise<boolean> {
  return withRunLock(runId, async () => {
    const notices = deps.repos.vrDayNoticeRepo
    if (!force && await notices.has(runId, day, kind)) return false
    const sent = await notifyDay(deps, runId, text, kind)
    if (sent.recorded > 0) await notices.put(runId, day, kind)
    return true
  })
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
