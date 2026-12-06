import type { readForPlan } from './runs'
import { splitMismatchViews } from './split-views'
import { planView } from './view'

export type IbPlanRead = Awaited<ReturnType<typeof readForPlan>>

/**
 * Whether the order day's plan is blocked as the run stands (a pause, a hold, a split pending or one the calendar expects, an ended cycle, no close): the plan
 * is built with no stored reference and no assumptions, which only the orders depend on.
 */
export function blockedNow({ parts, cycle, morning, waiting, target, expectedSplit, splitBlock, splitPending }: IbPlanRead): boolean {
  return planView({
    run: parts.run, cycle, morning, storedRef: null, date: target, waiting, assumedSplits: [], assumedDays: [], notCountedYet: null, early: [], expectedSplit,
    splitBlock, splitMismatches: splitMismatchViews(parts, cycle), splitPending,
  }).blocked !== null
}

/** Whether the owner's "now / next trading day" choice means anything for this run: it is active and its order day's plan is not blocked. */
export function reverseChoiceApplies(read: IbPlanRead): boolean {
  return !blockedNow(read)
}
