import type { ISODate } from '@st/core'
import {
  formatT, ibBudgetCents, ibPlan,
  type IbMorning, type IbRef, type IbShaping,
} from '@st/strategies/infinite-buying'
import type { IbAssumption } from './assumed'
import { assumedExplain, assumedForPlan, type IbAssumedDayView, type IbEarlyView } from './assumed-views'
import type { IbExpectedSplit } from './expected-split'
import { paramsOf, type IbParts } from './load'
import type { IbCycleRow, IbRefPriceRow, IbRunRow } from './repo-types'
import type { IbSplitBlock } from './split-block'
import { assumedSplitViews, splitMismatchViews, type IbAssumedSplitView, type IbSplitMismatchView } from './split-views'
import type { IbPlanView } from './view-types'

const shapingOf = (r: IbRunRow): IbShaping => ({
  takeProfitPpm: r.takeProfitPpm, takeProfitType: r.takeProfitType, acceptancePpm: r.acceptancePpm, firstBigPpm: r.firstBigPpm,
  midBigPpm: r.midBigPpm, ladderCoverPpm: r.ladderCoverPpm, ladderMaxRows: r.ladderMaxRows,
})

/**
 * `date` is the order day; it differs from the morning's date only when the cycle ended on an earlier morning.
 * `waiting` is `ensureCycle`'s: an ended cycle is then `unsettled` (its end rests on an assumption), not short of funds. `waitingClose` is
 * `ensureCycle`'s too and is set on an `unsettled` plan only (absent: null).
 * `assumedSplits` is `assumedSplitViews`' and is kept on a blocked plan too.
 * `assumedDays`, `notCountedYet` and `early` are `assumedForPlan`'s, and so are `closePendingDay` and `takeProfitBooked` (both optional): they are kept on a blocked plan too, and the steps that explain the days
 * come before the plan's own, which a blocked plan does not have. `assumedDays`, `notCountedYet` and `early` are required (a caller that has none passes none, on purpose); the other two are optional.
 * `expectedSplit` is `expectedSplitFor`'s, required for the same reason: a plan read back as it was logged passes none. With one, a plan
 * that is not `paused` is `split-expected` and has no orders, whatever the closes and the cycle say.
 * `cancelled` (default false): the plan's day has a cancel mark; a plan that is not `paused` is then `cancelled`, with no orders, before all else.
 * `splitPending` is `readForPlan`'s (default false: a caller that does not read the pending splits): while set, a plan that is not `paused`
 * is `split-pending`, read with no last close (the stored closes are on the old basis) and no orders, whatever the calendar and the books say.
 * `splitBlock` is `splitBlockFor`'s, required for the same reason (a caller that has none passes null on purpose): a plan that is neither
 * `paused` nor `split-expected` is then `split-merge`, `split-books`, `price-old-terms` or `split-jump`, with no orders, before the cycle's end
 * and the close are looked at. `splitMismatches` is `splitMismatchViews`'; it and the block are kept on a blocked plan too.
 * With no stored price a plan that nothing else blocks is `no-price`: no orders, no reference and no buy amount, the star price kept.
 * `lastCloseStands` (the simulator and the log check only) works it out from the last close instead, marked `provisional`.
 */
export function planView(i: {
  run: IbRunRow; cycle: IbCycleRow; morning: IbMorning; storedRef: IbRefPriceRow | null; date?: ISODate; waiting?: boolean; waitingClose?: ISODate | null
  assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[]; notCountedYet: ISODate | null; early: IbEarlyView[]; expectedSplit: IbExpectedSplit | null
  /** `assumedForPlan`'s; absent: null and false. */ closePendingDay?: IbAssumedDayView | null; takeProfitBooked?: boolean
  splitBlock: IbSplitBlock | null; splitMismatches: IbSplitMismatchView[]; splitPending?: boolean; cancelled?: boolean; lastCloseStands?: true
}): IbPlanView {
  const { run, cycle, morning: m, storedRef } = i
  const lastClose = i.splitPending === true ? null : m.lastClose
  const { assumedDays } = i
  const assumedSteps = assumedExplain(assumedDays)
  const base: IbPlanView = {
    date: i.date ?? m.date, provisional: false, blocked: null, kind: m.kind, mode: m.mode, reverseDay: m.reverseDay, reverseEnteredOn: m.reverseEnteredOn,
    reverseReason: m.reverseReason, t: formatT(m.t), shares: m.books.shares, avg: m.books.shares > 0 ? m.books.avg : null,
    cashCents: m.books.cashCents, budgetCents: ibBudgetCents(m.books.cashCents, m.t, cycle.splits), buyAmountCents: 0, starPrice: null,
    starPpm: null, ref: null, lastClose, prevCloses: m.prevCloses, orders: [], warnings: m.warnings, explain: assumedSteps,
    assumedSplits: i.assumedSplits, assumedDays, notCountedYet: i.notCountedYet, closePendingDay: i.closePendingDay ?? null, takeProfitBooked: i.takeProfitBooked ?? false,
    waitingClose: null, early: i.early, expectedSplit: i.expectedSplit, splitBlock: i.splitBlock, splitMismatches: i.splitMismatches,
    reverseAboveTenths: m.reverseAboveTenths ?? (cycle.splits - 1) * 10, reverseOnPrice: m.reverseOnPrice,
  }
  if (run.status !== 'active' || m.kind === 'held') return { ...base, blocked: 'paused' }
  if (i.cancelled === true) return { ...base, blocked: 'cancelled' }
  if (i.splitPending === true) return { ...base, blocked: 'split-pending' }
  if (i.expectedSplit !== null) return { ...base, blocked: 'split-expected' }
  if (i.splitBlock !== null) return { ...base, blocked: i.splitBlock.kind === 'price-old-terms' ? i.splitBlock.kind : `split-${i.splitBlock.kind}` }
  if (m.kind === 'cycle-ended') return i.waiting ? { ...base, blocked: 'unsettled', waitingClose: i.waitingClose ?? null } : { ...base, blocked: 'no-funds' }
  if (lastClose === null || lastClose <= 0n) return { ...base, blocked: 'no-close' }
  const ref: IbRef = storedRef ? { price: storedRef.price, source: storedRef.source } : { price: lastClose, source: 'provisional-close' }
  // `ibPlan` reads the threshold from the morning (`m.reverseAboveTenths`), never from `cycle.reverse`: only the replay calls `reverseAboveOn`.
  const plan = ibPlan(m, { cycle: paramsOf(cycle), ref, shaping: shapingOf(run), costPpm: cycle.costPpm })
  if (storedRef === null && i.lastCloseStands !== true) return { ...base, blocked: 'no-price', starPrice: plan.starPrice, starPpm: plan.starPpm }
  return {
    ...base, provisional: storedRef === null, ref, buyAmountCents: plan.buyAmountCents, starPrice: plan.starPrice, starPpm: plan.starPpm,
    orders: plan.orders, warnings: plan.warnings, explain: [...assumedSteps, ...plan.explain],
  }
}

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
  cancelled?: boolean
  lastCloseStands?: true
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
