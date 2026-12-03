import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { formatT, ibReplay, type IbSettings } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { changeToWrite, withChange } from './reverse-change'
import type { IbRunRow } from './repo-types'
import { checkReverseFits, readForPlan, type IbReadDeps } from './runs'
import { sliceOf } from './slice'
import { planView } from './view'

export interface IbSettingsCheck {
  /**
   * 'enters' / 'leaves': the order day's plan would be reverse / no longer reverse with the save; null when it would not change,
   * and always null for a run that is not active or a plan that is blocked now.
   */
  flip: 'enters' | 'leaves' | null
  /**
   * True only when `flip` is not null and the same proposal with the threshold change dated the next trading day (the rest of the save as it
   * is) gives no flip on the order day, so that "start from the next trading day" defers something. False for a null flip, and for a flip
   * the threshold does not cause (a fee rate that tips the cash trigger).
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

type PlanRead = Awaited<ReturnType<typeof readForPlan>>

/**
 * Whether the order day's plan is blocked as the run stands (a pause, a hold, a split the calendar expects, an ended cycle, no close): the plan
 * is built with no stored reference and no assumptions, which only the orders depend on.
 */
function blockedNow({ parts, cycle, morning, waiting, target, expectedSplit }: PlanRead): boolean {
  return planView({
    run: parts.run, cycle, morning, storedRef: null, date: target, waiting, assumedSplits: [], assumedDays: [], notCountedYet: null, early: [], expectedSplit,
  }).blocked !== null
}

/**
 * Whether the owner's "now / next trading day" choice means anything for this run: it is active and its order day's plan is not blocked.
 * Inside the run lock (it may freeze the next cycle, as every read does).
 */
export async function reverseChoiceApplies(run: IbRunRow, deps: IbReadDeps): Promise<boolean> {
  return !blockedNow(await readForPlan(run, deps))
}

/**
 * What the order day's mode would be with the whole save `s` and the fee rate `costPpm`, against what it is now. Under the run lock; nothing is
 * written but the cycle `ensureCycle` may freeze. The proposal is the run with `s`, the latest cycle with `costPpm` (the one cycle a settings
 * save changes) and, when `s` carries the key, the change `updateIbSettings` would write for the order day. Throws IbBadInput as it does.
 */
export function checkIbSettings(run: IbRunRow, s: IbSettings, costPpm: number, deps: IbReadDeps): Promise<IbSettingsCheck> {
  return withRunLock(run.id, async () => {
    const read = await readForPlan(run, deps)
    const { parts, cycle, morning, waiting, target } = read
    const carried = s.reverseAboveTenths !== undefined
    const resolved = carried ? (s.reverseAboveTenths ?? null) : (parts.run.reverseAboveTenths ?? null)
    checkReverseFits(resolved, [cycle.splits, s.splits])
    const proposedCycle = { ...cycle, costPpm }
    const writes = carried && (morning.kind !== 'cycle-ended' || waiting)
    const replayWith = (day: ISODate) => {
      const change = writes ? changeToWrite(parts, cycle, day, resolved) : null
      const proposed = {
        ...(change === null ? parts : withChange(parts, change)),
        run: { ...parts.run, ...s, costPpm, reverseAboveTenths: resolved },
        cycles: [...parts.cycles.slice(0, -1), proposedCycle],
      }
      return ibReplay({ ...sliceOf(proposed, proposedCycle), target })
    }
    const next = replayWith(target)
    const was = morning.kind === 'reverse'
    const flip = blockedNow(read) || was === (next.kind === 'reverse') ? null : next.kind === 'reverse' ? 'enters' : 'leaves'
    const deferrable = flip !== null && (replayWith(nextTradingDay(target)).kind === 'reverse') === was
    return { flip, deferrable, date: target, t: formatT(next.t), reverseDay: next.reverseDay, aboveTenths: next.reverseAboveTenths ?? (cycle.splits - 1) * 10 }
  })
}
