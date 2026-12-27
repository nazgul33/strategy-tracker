import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { formatT, ibReplay, type IbSettings } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { endedNow } from './entry'
import { blockedNow } from './plan-blocked'
import { partsWith, resolveTenths, withChange } from './reverse-change'
import type { IbRunRow } from './repo-types'
import { carriedOf, checkReverseFits, readForPlan, type IbPlanDeps } from './runs'
import { sliceOf } from './slice'

export interface IbSettingsCheck {
  /**
   * 'enters' / 'leaves': the order day's plan would be reverse / no longer reverse with the save; null when it would not change,
   * and always null for a run that is not active, a plan that is blocked now or a latest cycle that has ended (`endedNow`).
   */
  flip: 'enters' | 'leaves' | null
  /**
   * True only when `flip` is not null and the same proposal with the reverse-settings change dated the next trading day (the rest of the save as it
   * is) gives no flip on the order day, so that "start from the next trading day" defers something. False for a null flip, and for a flip
   * the reverse settings do not cause (a fee rate that tips stay condition 2: the cash cannot buy one share).
   */
  deferrable: boolean
  /** The order day. */
  date: ISODate
  /** `formatT` of the proposed morning's T. */
  t: string
  /** Of the proposed morning. */
  reverseDay: number
  /** The value that would apply to the order day, resolved. */
  aboveTenths: number
}

/**
 * What the order day's mode would be with the whole save `s` and the fee rate `costPpm`, against what it is now. Under the run lock; nothing is
 * written but the cycle `ensureCycle` may freeze. The proposal is the run with `s`, the latest cycle with `costPpm` (the one cycle a settings
 * save changes; undefined, as in a save without a fee rate, leaves the cycle's own rate and the run's) and, when `s` carries the reverse keys, the change `updateIbSettings` would write for the order day. Throws IbBadInput as it does.
 */
export function checkIbSettings(run: IbRunRow, s: IbSettings, costPpm: number | undefined, deps: IbPlanDeps): Promise<IbSettingsCheck> {
  return withRunLock(run.id, async () => {
    const read = await readForPlan(run, deps)
    const { parts, cycle, morning, waiting, target } = read
    const carried = carriedOf(s)
    const resolved = carried.tenths !== undefined ? carried.tenths : (parts.run.reverseAboveTenths ?? null)
    checkReverseFits(resolved, [cycle.splits, s.splits])
    const proposedCycle = costPpm === undefined ? cycle : { ...cycle, costPpm }
    // The save writes nothing onto an ended cycle (`writeLocked`), so nothing can flip it and there is no day to choose.
    const ended = endedNow(morning, waiting, await deps.repos.ibSettleRepo.latestForCycle(run.id, cycle.id))
    const writes = (carried.tenths !== undefined || carried.onPrice !== undefined) && !ended
    const replayWith = (day: ISODate) => {
      const rows = writes ? withChange(parts, cycle, day, carried) : null
      const proposed = {
        ...(rows === null ? parts : partsWith(parts, { runId: run.id, cycleId: cycle.id, from: day, rows })),
        run: { ...parts.run, ...s, ...(costPpm === undefined ? {} : { costPpm }) },
        cycles: [...parts.cycles.slice(0, -1), proposedCycle],
      }
      return ibReplay({ ...sliceOf(proposed, proposedCycle), target })
    }
    const next = replayWith(target)
    const was = morning.kind === 'reverse'
    const flip = ended || blockedNow(read) || was === (next.kind === 'reverse') ? null : next.kind === 'reverse' ? 'enters' : 'leaves'
    const deferrable = flip !== null && (replayWith(nextTradingDay(target)).kind === 'reverse') === was
    return { flip, deferrable, date: target, t: formatT(next.t), reverseDay: next.reverseDay, aboveTenths: next.reverseAboveTenths ?? resolveTenths(null, cycle.splits) }
  })
}
