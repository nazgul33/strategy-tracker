import type { ISODate } from '@st/core'
import type {
  IbDayKind, IbExplainStep, IbMode, IbOrder, IbRef, IbSettings, IbWarning,
} from '@st/strategies/infinite-buying'
import type { RunStatus } from '../repo-types'
import type { RunPauseCause } from '../run-split-types'
import type { OpenSplitDto } from '../split-open'
import type { IbAssumedDayView, IbEarlyView } from './assumed-views'
import type { IbExpectedSplit } from './expected-split'
import type { IbCancelBy, IbPlanPartName, IbPlanPrice } from './repo-types'
import type { IbReverseView } from './reverse-view'
import type { IbLastSettleView } from './settle-undo'
import type { IbRowBlock, IbSplitBlock } from './split-block'
import type { IbAssumedSplitView, IbSplitMismatchView } from './split-views'
import type { IbCycleView } from './view-cycles'
import type { OutOrder } from '../today-answer'

export interface IbRunView {
  id: number; name: string; ticker: string; status: RunStatus; costPpm: number; createdAt: string
  /** `split` for a run the app paused; null for his own pause and an active run. */
  pauseCause: RunPauseCause | null; settings: IbSettings
  /** The first day the run assumes fills for; null: it assumes none. */
  assumeFrom: ISODate | null
  /** The New York date the run was closed; null for a run that is not closed. */
  closedOn: ISODate | null
}
export interface IbPlanView {
  date: ISODate; provisional: boolean
  blocked: 'paused' | 'cancelled' | 'split-pending' | 'split-expected' | 'split-merge' | 'split-books' | 'split-jump' | 'price-old-terms' | 'no-close' | 'no-funds' | 'unsettled' | 'no-price' | null
  kind: IbDayKind; mode: IbMode; reverseDay: number; reverseEnteredOn: ISODate | null; reverseReason: 't' | 'price' | null
  t: string; shares: number; avg: bigint | null; cashCents: number
  budgetCents: number; buyAmountCents: number; starPrice: bigint | null; starPpm: number | null
  ref: IbRef | null; lastClose: bigint | null; prevCloses: bigint[]
  orders: IbOrder[]; warnings: IbWarning[]; explain: IbExplainStep[]
  /** The recorded splits the run has not answered yet; the figures above already count them. */
  assumedSplits: IbAssumedSplitView[]
  /** The assumed days the plan says: the open ones and the day before `date`. The figures above already count their fills. */
  assumedDays: IbAssumedDayView[]
  /** The newest finished day while its orders wait for its close: nothing of it is counted yet. */
  notCountedYet: ISODate | null
  /** That day shaped as an assumed day (close and high null, no flag, no rows) with its `book`; null when there is none. Not logged. */
  closePendingDay: IbAssumedDayView | null
  /** A take-profit fill is booked dated the plan's day (`takeProfitBookedOn`). Logged; a row logged before it was kept lacks it: false. */
  takeProfitBooked: boolean
  /** On an `unsettled` plan: the not-counted-yet day when the wait is for that day's close only (`waitingClose`); null for every other plan. */
  waitingClose: ISODate | null
  /**
   * The days whose take-profit alone is assumed from the candles before their close is counted. The run's books count a `why: 'assumed'` one at once;
   * the plan's figures count only one dated before the plan's day (the order day's own early fill counts from the next morning).
   */
  early: IbEarlyView[]
  /** The calendar entry no answer covers yet: the plan is `split-expected` while it is set (and the run is not paused). */
  expectedSplit: IbExpectedSplit | null
  /** What `splitBlockFor` found: the plan is `split-<kind>` (`price-old-terms`: that name) while it is set, unless the run is paused or a calendar entry blocks it. */
  splitBlock: IbSplitBlock | null
  /** The answers to a recorded split whose ratio is not the recorded one (`splitMismatchViews`); kept on a blocked plan too. */
  splitMismatches: IbSplitMismatchView[]
  /** The threshold, in tenths, the plan's morning used (resolved: never null). Logged with the state. */
  reverseAboveTenths: number
  /** Whether the price trigger applied to the plan's morning. Logged with the state. */
  reverseOnPrice: boolean
}
export interface IbBooksView {
  shares: number; avg: bigint | null; cashCents: number; surplusCents: number; evalCents: number | null; valueCents: number | null
  /** The fees of the booked fills of every cycle and of the assumed fills that count (the early take-profits included). */
  runFeesCents: number
}
export interface IbFixedPart {
  part: IbPlanPartName
  /** null: the stored orders cannot be read. */
  orders: IbOrder[] | null
  price: IbPlanPrice | null
  /** Epoch seconds. */
  fixedAt: number
}
/** What is fixed for the plan's day. `differs`: the parts `differsFrom` names, empty for a cancelled day and for a run that is not active. */
export interface IbFixedDay { date: ISODate; parts: IbFixedPart[]; differs: IbPlanPartName[]; cancelled: IbCancelBy | null }
/** A list of a day that a split voided: `n` is the voiding's number, `fixedAt` epoch seconds, `orders` empty when they cannot be read. */
export interface IbVoidedList { n: number; fixedAt: number; orders: IbOrder[] }
export interface IbRunDetail {
  run: IbRunView; today: ISODate; /** The New York time of the read, 'HH:MM'. */ nowTime: string; fillDate: ISODate; lastClose: { date: ISODate; close: bigint } | null
  cycle: IbCycleView; books: IbBooksView; plan: IbPlanView
  /** The split that stops the run, or would; also for a run he paused himself. */
  splitHold: OpenSplitDto | null
  /** The open assumed days of the latest cycle, flagged ones included. */
  pendingCount: number
  /** The run's waiting screenshot rows. */
  waitingCount: number
  /** How the plan's day stands (`sentOf`): no part fixed or the day cancelled, else whether `fixed.differs` names a part. */
  sent: 'none' | 'same' | 'differs'
  /** `fixedDayOf`'s for the plan's day: null when no part is fixed and the day has no cancel mark. */
  fixed: IbFixedDay | null
  /** `warnDays`': the days a typed fill would settle. */
  warnDays: { date: ISODate; assumedFills: number | null }[]
  /** `settledByFills`': the days that would be assumed days but for their booked fills, with those fills' ids. */
  settledByFills: { date: ISODate; fillIds: number[] }[]
  /** The reverse threshold on the order day, and the change that waits to apply (`reverseView`). */
  reverse: IbReverseView
  /** Whether a cash correction is accepted now: the run is not closed, and the latest cycle has no buy and does not wait to be settled (`cashLanding`). */
  cashAdjustable: boolean
  /** The newest settle record of the latest cycle (`lastSettleView`): null when it has none. */
  lastSettle: IbLastSettleView | null
  /** The plan's day's newest orders message was sent to no chat: its delivery is `none` (`dayDelivery`). */
  undelivered: boolean
  /** The outside calendar called today closed and the active run has no "The market is open" mark, no close part and no cancel mark for today. */
  marketClosed: boolean
  /** `dayCancelView`'s: today's lists that a split voided; null with none. */
  dayCancel: IbDayCancelView | null
}
/**
 * `orders`: what may still be at the broker (none when `same`); `unreadable`: a stored list cannot be read, so they are not all of it.
 * `replacesAt`: the New York time of the list a new one replaced, null while no new list stands. `fillToday`: a fill of today is booked or waits.
 */
export interface IbDayCancelView { orders: OutOrder[]; unreadable: boolean; replacesAt: string | null; same: boolean; fillToday: boolean }
export interface IbRunSummary extends IbRunView {
  cycleSeq: number; kind: IbDayKind; reverseDay: number; t: string; shares: number; cashCents: number; surplusCents: number; valueCents: number | null
  pendingCount: number
  /** The run's waiting screenshot rows. */
  waitingCount: number
  /** As the detail's. */
  splitHold: OpenSplitDto | null
  /** `rowBlockOf`'s: today's price blocks the orders of this active run. */
  blocked: IbRowBlock | null
}
