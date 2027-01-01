import type { readForPlan } from './runs'
import { planFor } from './view'

export type IbPlanRead = Awaited<ReturnType<typeof readForPlan>>

/**
 * Whether the order day's plan is blocked as the run stands (a cancelled day, a pause, a hold, a split pending or one the calendar expects, an ended cycle, no close): the plan
 * is built with no stored reference and no assumptions, which only the orders depend on. `no-price` does not count: it plans with no price on
 * purpose.
 */
export function blockedNow({ parts, cycle, morning, waiting, target, expectedSplit, splitBlock, splitPending, cancelled }: IbPlanRead): boolean {
  const { blocked } = planFor(parts, cycle, morning, { storedRef: null, date: target, waiting, expectedSplit, splitBlock, splitPending, cancelled, assumed: null })
  return blocked !== null && blocked !== 'no-price'
}

/** Whether the owner's "now / next trading day" choice means anything for this run: it is active and its order day's plan is not blocked. */
export function reverseChoiceApplies(read: IbPlanRead): boolean {
  return !blockedNow(read)
}
