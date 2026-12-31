import { withRunLock } from '../run-lock'
import { assumption } from './assumed'
import { differsFrom, storedDaysOf, type IbStoredDay } from './day-plan'
import type { IbParts } from './load'
import type { IbCycleRow, IbPlanPartName, IbRunRow } from './repo-types'
import { readForPlan, type IbPlanDeps } from './runs'
import { planFor, type IbPlanView } from './view'

export interface OrderDayPlan { parts: IbParts; cycle: IbCycleRow; plan: IbPlanView }

/** Inside the run lock: the order day's plan as the run page shows it, with what it was read from. */
export async function orderDayPlan(run: IbRunRow, deps: IbPlanDeps): Promise<OrderDayPlan> {
  const { parts, cycle, morning, waiting, waitingClose, target, expectedSplit, storedRef, splitBlock, splitPending, cancelled } = await readForPlan(run, deps)
  const plan = planFor(parts, cycle, morning, {
    storedRef, date: target, waiting, waitingClose, expectedSplit, splitBlock, splitPending, cancelled, assumed: { days: assumption(parts, cycle), on: target },
  })
  return { parts, cycle, plan }
}

/** The plan as it would be now, its cycle, the day's stored parts and the parts the two differ in (never empty). */
export interface IbDayChange { plan: IbPlanView; cycleSeq: number; day: IbStoredDay; differs: IbPlanPartName[] }

/** `dayChange` for a caller that holds the run's lock. */
export async function dayChangeLocked(run: IbRunRow, deps: IbPlanDeps): Promise<IbDayChange | null> {
  const { repos } = deps
  const current = await repos.ibRunRepo.get(run.id)
  // A paused run's fixed parts carry their cancel mark: the owner's pause and a split hold both write it.
  if (!current || current.status !== 'active') return null
  const { cycle, plan } = await orderDayPlan(current, deps)
  if (await repos.ibDayCancelRepo.get(run.id, plan.date)) return null
  const [day] = storedDaysOf(await repos.ibDayPlanRepo.forDates(run.id, [plan.date]))
  if (day === undefined) return null
  const differs = differsFrom(day, plan, cycle.seq)
  return differs.length === 0 ? null : { plan, cycleSeq: cycle.seq, day, differs }
}

/**
 * The order day's plan against its stored parts (`differsFrom`), under the run lock. Null when no part is fixed, the day is cancelled, the run
 * is not active, or nothing differs. It writes no part and no log row.
 */
export function dayChange(run: IbRunRow, deps: IbPlanDeps): Promise<IbDayChange | null> {
  return withRunLock(run.id, () => dayChangeLocked(run, deps))
}
