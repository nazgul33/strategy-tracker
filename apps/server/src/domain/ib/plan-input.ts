import type { ISODate } from '@st/core'
import type { IbMorning } from '@st/strategies/infinite-buying'
import { assumption, type IbAssumption } from './assumed'
import { assumedForPlan } from './assumed-views'
import { ensureCycle } from './cycles'
import { expectedSplitFor, type IbExpectedSplit } from './expected-split'
import type { IbLoadRepos, IbParts } from './load'
import type { IbCycleRow, IbRefPriceRow, IbRunRow } from './repo-types'
import type { IbSplitBlock } from './split-block'
import { assumedSplitViews, splitMismatchViews } from './split-views'
import { planView, type IbPlanView } from './view'

/**
 * What a site says about the plan it builds; `planFor` fills the rest from the parts. A site names every argument it does not share with the
 * others, so a deliberate difference shows at the call: `run` overrides the parts' run (a log check reads a row as an active run's), `storedRef`,
 * `expectedSplit` and `splitBlock` are required (a site with none passes null on purpose), and `assumed` is the assumption the plan stands on and
 * the day it is cut at (`assumedForPlan`); null: no assumed days and no assumed splits.
 */
export interface IbPlanSite {
  run?: IbRunRow
  storedRef: IbRefPriceRow | null
  date?: ISODate
  waiting?: boolean
  waitingClose?: ISODate | null
  expectedSplit: IbExpectedSplit | null
  splitBlock: IbSplitBlock | null
  splitPending?: boolean
  assumed: { days: IbAssumption; on: ISODate } | null
}

/** The day's plan from the parts: `planView` with the assumed splits, the assumed days of the site's cut and the split mismatches filled in. */
export function planFor(parts: IbParts, cycle: IbCycleRow, morning: IbMorning, site: IbPlanSite): IbPlanView {
  const { run, assumed, ...rest } = site
  return planView({
    ...rest, run: run ?? parts.run, cycle, morning,
    assumedSplits: assumed === null ? [] : assumedSplitViews(parts, cycle),
    ...(assumed === null ? { assumedDays: [], notCountedYet: null, early: [] } : assumedForPlan(assumed.days, assumed.on)),
    splitMismatches: splitMismatchViews(parts, cycle),
  })
}

/**
 * The read a morning plan starts from: `ensureCycle` for `day` (it freezes the next cycle when the last one has ended), the cycle's assumption
 * and the split the calendar expects on `day`. Inside the run lock. It is not `readForPlan`: that one works out the order day from the clock,
 * reads the day's stored reference and the pending splits, and the morning passes take the day as given and read the reference themselves.
 */
export async function readDay(repos: IbLoadRepos, run: IbRunRow, day: ISODate) {
  const read = await ensureCycle(run, repos, day)
  const days = assumption(read.parts, read.cycle)
  const expectedSplit = await expectedSplitFor(read.parts, repos, day)
  return { ...read, days, expectedSplit }
}
