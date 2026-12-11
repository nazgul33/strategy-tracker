import type { ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import { prevTradingDay } from '@st/calendar'
import {
  formatT, ibBooks, ibBudgetCents, ibCloseAt, ibPlan, splitBand,
  type IbDayKind, type IbExplainStep, type IbMode, type IbMorning, type IbOrder, type IbRef, type IbSettings, type IbShaping, type IbWarning,
} from '@st/strategies/infinite-buying'
import type { RunStatus } from '../repo-types'
import { assumption, countedFillsOf, type IbAssumption } from './assumed'
import { assumedExplain, assumedForPlan, settledByFills, warnDays, type IbAssumedDayView, type IbEarlyView } from './assumed-views'
import { cashLanding } from './cash-rule'
import { asOfDay, closedOnOf } from './closed'
import type { IbExpectedSplit } from './expected-split'
import { paramsOf, type IbParts } from './load'
import type { IbCycleRow, IbRefPriceRow, IbRunRow, IbSettleRow, IbSplitTrigger } from './repo-types'
import { fillDay, orderDay, type NyNow } from './order-day'
import { orderDto, sameOrders } from './order-wire'
import { reverseView, type IbReverseView } from './reverse-view'
import { lastSettleView, type IbLastSettleView } from './settle-undo'
import { sliceOf } from './slice'
import { holdSplitOn, openSplitHold } from './split-hold-rule'
import type { IbSplitBlock } from './split-block'
import { assumedSplitViews, splitMismatchViews, type IbAssumedSplitView, type IbSplitMismatchView } from './split-views'
import { cycleViewOf, type IbCycleView } from './view-cycles'

export { cycleViews, type IbCycleView, type IbLaterSplit } from './view-cycles'

export interface IbRunView {
  id: number; name: string; ticker: string; status: RunStatus; costPpm: number; createdAt: string
  holdReason: 'split-suspected' | null; settings: IbSettings
  /** The first day the run assumes fills for; null: it assumes none. */
  assumeFrom: ISODate | null
  /** The New York date the run was closed; null for a run that is not closed. */
  closedOn: ISODate | null
}
export interface IbPlanView {
  date: ISODate; provisional: boolean
  blocked: 'paused' | 'split-pending' | 'split-expected' | 'split-merge' | 'split-books' | 'split-jump' | 'no-close' | 'no-funds' | 'unsettled' | null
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
  /** The split the owner has to deal with first (`splitBlockFor`): the plan is `split-<kind>` while it is set, unless the run is paused or a calendar entry blocks it. */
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
export interface IbSplitHoldView {
  prevDate: ISODate | null; prevClose: bigint | null; lastDate: ISODate | null; lastClose: bigint | null
  suggested: { ratioNum: number; ratioDen: number } | null
  /** What raised the hold; null for a hold stored before the evidence was kept (and for none). */
  trigger: IbSplitTrigger | null
  /** The day a split would take effect for the hold (`holdSplitOn`); null for none. */
  splitOn: ISODate | null
}
export interface IbRunDetail {
  run: IbRunView; today: ISODate; /** The New York time of the read, 'HH:MM'. */ nowTime: string; fillDate: ISODate; lastClose: { date: ISODate; close: bigint } | null
  cycle: IbCycleView; books: IbBooksView; plan: IbPlanView; splitHold: IbSplitHoldView | null
  /** The open assumed days of the latest cycle, flagged ones included. */
  pendingCount: number
  /** The run's waiting screenshot rows. */
  waitingCount: number
  /** How the orders sent for the plan's day stand to the plan's orders (`sentAgainst`): none sent, the same, or not the same any more. */
  sent: 'none' | 'same' | 'differs'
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
  /** The plan's day's newest orders message (a provisional one included) was sent to no chat: its delivery is `none` (`dayDelivery`). */
  undelivered: boolean
}
export interface IbRunSummary extends IbRunView {
  cycleSeq: number; kind: IbDayKind; reverseDay: number; t: string; shares: number; cashCents: number; surplusCents: number; valueCents: number | null
  pendingCount: number
  /** The run's waiting screenshot rows. */
  waitingCount: number
}

export function runView(r: IbRunRow): IbRunView {
  return {
    id: r.id, name: r.name, ticker: r.ticker, status: r.status, costPpm: r.costPpm, createdAt: r.createdAt, holdReason: r.holdReason, assumeFrom: r.assumeFrom, closedOn: r.closedOn,
    settings: {
      splits: r.splits, poolCents: r.poolCents, volatilityPpm: r.volatilityPpm, takeProfitPpm: r.takeProfitPpm, takeProfitType: r.takeProfitType,
      acceptancePpm: r.acceptancePpm, firstBigPpm: r.firstBigPpm, midBigPpm: r.midBigPpm, ladderCoverPpm: r.ladderCoverPpm, ladderMaxRows: r.ladderMaxRows,
      compounding: r.compounding, ...(r.reverseAboveTenths == null ? {} : { reverseAboveTenths: r.reverseAboveTenths }),
      ...(r.reverseOnPrice ? { reverseOnPrice: true } : {}),
    },
  }
}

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
 * `splitPending` is `readForPlan`'s (default false: a caller that does not read the pending splits): while set, a plan that is not `paused`
 * is `split-pending`, read with no last close (the stored closes are on the old basis) and no orders, whatever the calendar and the books say.
 * `splitBlock` is `splitBlockFor`'s, required for the same reason (a caller that has none passes null on purpose): a plan that is neither
 * `paused` nor `split-expected` is then `split-merge`, `split-books` or `split-jump`, with no orders, before the cycle's end and the close are
 * looked at. `splitMismatches` is `splitMismatchViews`'; it and the block are kept on a blocked plan too.
 */
export function planView(i: {
  run: IbRunRow; cycle: IbCycleRow; morning: IbMorning; storedRef: IbRefPriceRow | null; date?: ISODate; waiting?: boolean; waitingClose?: ISODate | null
  assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[]; notCountedYet: ISODate | null; early: IbEarlyView[]; expectedSplit: IbExpectedSplit | null
  /** `assumedForPlan`'s; absent: null and false. */ closePendingDay?: IbAssumedDayView | null; takeProfitBooked?: boolean
  splitBlock: IbSplitBlock | null; splitMismatches: IbSplitMismatchView[]; splitPending?: boolean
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
  if (i.splitPending === true) return { ...base, blocked: 'split-pending' }
  if (i.expectedSplit !== null) return { ...base, blocked: 'split-expected' }
  if (i.splitBlock !== null) return { ...base, blocked: `split-${i.splitBlock.kind}` }
  if (m.kind === 'cycle-ended') return i.waiting ? { ...base, blocked: 'unsettled', waitingClose: i.waitingClose ?? null } : { ...base, blocked: 'no-funds' }
  if (lastClose === null || lastClose <= 0n) return { ...base, blocked: 'no-close' }
  const ref: IbRef = storedRef ? { price: storedRef.price, source: storedRef.source } : { price: lastClose, source: 'provisional-close' }
  // `ibPlan` reads the threshold from the morning (`m.reverseAboveTenths`), never from `cycle.reverse`: only the replay calls `reverseAboveOn`.
  const plan = ibPlan(m, { cycle: paramsOf(cycle), ref, shaping: shapingOf(run), costPpm: cycle.costPpm })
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

// Rows come in ascending trade date; the newest is last. Its date and price only: the views carry no high.
function newestClose(parts: IbParts): { date: ISODate; close: bigint } | null {
  const last = parts.closes.at(-1)
  return last === undefined ? null : { date: last.date, close: last.close }
}

/** The open assumed days: those with an assumed fill that counts or with a flag. */
export const openDays = (a: IbAssumption): number => a.days.filter((d) => d.open).length

/** The holding is valued at the newest stored close, read through the recorded splits as of `morning`. `a` is the assumption of `cycle`. */
function booksView(parts: IbParts, cycle: IbCycleRow, morning: ISODate, a: IbAssumption): IbBooksView {
  const slice = sliceOf(parts, cycle)
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  const last = newestClose(parts)
  const evalCents = last === null ? null : Number(roundDiv(ibCloseAt(last, slice.priceSplits, morning) * BigInt(b.shares), 100n))
  return {
    shares: b.shares, avg: b.shares > 0 ? b.avg : null, cashCents: b.cashCents, surplusCents: cycle.surplusCents, evalCents,
    valueCents: evalCents === null ? null : evalCents + b.cashCents + cycle.surplusCents,
    runFeesCents: parts.fills.reduce((s, f) => s + f.fee, 0) + countedFillsOf(a).reduce((s, f) => s + f.feeCents, 0),
  }
}

/**
 * The open hold as its row tells it: a `closes` or `missing` hold names the two days before its own and the prices it saw; a `premarket` hold
 * names the last close's day and the hold's own day with the two prices it compared; a hold with no trigger (stored before the evidence was
 * kept) reads the closes stored now.
 */
function splitHoldView(parts: IbParts): IbSplitHoldView | null {
  if (parts.run.holdReason === null) return null
  const hold = openSplitHold(parts.holds)
  if (!hold) return { prevDate: null, prevClose: null, lastDate: null, lastClose: null, suggested: null, trigger: null, splitOn: null }
  const trigger = hold.splitTrigger ?? null
  const splitOn = holdSplitOn(hold)
  const prevDate = prevTradingDay(splitOn)
  const view = (prevClose: bigint | null, lastClose: bigint | null): IbSplitHoldView => ({
    prevDate, prevClose, lastDate: splitOn, lastClose, suggested: prevClose === null || lastClose === null ? null : splitBand(prevClose, lastClose), trigger, splitOn,
  })
  if (trigger !== null) return view(hold.priceBefore ?? null, hold.priceAfter ?? null)
  const closeOn = (d: ISODate) => parts.closes.find((c) => c.date === d)?.close ?? null
  return view(closeOn(prevDate), closeOn(splitOn))
}

/**
 * How the orders sent for the plan's day stand to the plan's orders, compared in wire form: `none` when nothing was sent for that day.
 * A sent row that cannot be read differs. A blocked plan has no orders, so a sent row with orders differs from it.
 */
export function sentAgainst(parts: IbParts, plan: Pick<IbPlanView, 'date' | 'orders'>): 'none' | 'same' | 'differs' {
  const sent = parts.sent.find((s) => s.tradeDate === plan.date)
  if (sent === undefined) return 'none'
  return sent.orders !== null && sameOrders(sent.orders.map(orderDto), plan.orders.map(orderDto)) ? 'same' : 'differs'
}

export function buildIbDetail(i: {
  parts: IbParts; cycle: IbCycleRow; morning: IbMorning; storedRef: IbRefPriceRow | null; now: NyNow; waiting?: boolean; waitingClose?: ISODate | null; waitingCount: number
  expectedSplit: IbExpectedSplit | null; splitBlock: IbSplitBlock | null; /** `readForPlan`'s; absent: none pending. */ splitPending?: boolean
  /** The latest cycle's newest settle record; absent: none. */ settle?: IbSettleRow | null
  /** `dayDelivery(...).undelivered` of the plan's day; absent: false. */ undelivered?: boolean
}): IbRunDetail {
  const { parts, cycle } = i
  const last = newestClose(parts)
  const target = asOfDay(parts.run, orderDay(i.now))
  // A closed run judges its days, and offers its fill date, as of its close date; the wire `today` and `nowTime` stay the clock's.
  const closedOn = closedOnOf(parts.run)
  const earlier = (day: ISODate): ISODate => (closedOn !== null && closedOn < day ? closedOn : day)
  const judged = earlier(i.now.today)
  // The newest close (up to the close date for a closed run), in the share basis of the plan's morning, which `books.evalCents` values the holding at; for every run (a later split is never applied to a closed run).
  const lastClose = last !== null ? { date: last.date, close: ibCloseAt(last, sliceOf(parts, cycle).priceSplits, i.morning.date) } : null
  const a = assumption(parts, cycle)
  const plan = planFor(parts, cycle, i.morning, {
    storedRef: i.storedRef, date: target, waiting: i.waiting, waitingClose: i.waitingClose, expectedSplit: i.expectedSplit, splitBlock: i.splitBlock,
    splitPending: i.splitPending, assumed: { days: a, on: target },
  })
  return {
    run: runView(parts.run), today: i.now.today, nowTime: i.now.time, fillDate: earlier(fillDay(i.now)), lastClose, cycle: cycleViewOf(parts, cycle),
    books: booksView(parts, cycle, i.morning.date, a), plan, splitHold: splitHoldView(parts),
    pendingCount: openDays(a), waitingCount: i.waitingCount, sent: sentAgainst(parts, plan), warnDays: warnDays(parts, cycle, a, judged),
    settledByFills: settledByFills(parts, cycle, judged),
    reverse: reverseView(parts, cycle, target, i.morning.kind === 'cycle-ended' && !i.waiting),
    cashAdjustable: parts.run.status !== 'closed' && cashLanding(parts, cycle, a, i.waiting ?? false) !== null,
    lastSettle: lastSettleView(parts, i.settle ?? null, target), undelivered: i.undelivered ?? false,
  }
}

export function buildIbSummary(i: { parts: IbParts; cycle: IbCycleRow; morning: IbMorning; waitingCount: number }): IbRunSummary {
  const a = assumption(i.parts, i.cycle)
  const books = booksView(i.parts, i.cycle, i.morning.date, a)
  return {
    ...runView(i.parts.run), cycleSeq: i.cycle.seq, kind: i.morning.kind, reverseDay: i.morning.reverseDay, t: formatT(i.morning.t),
    shares: books.shares, cashCents: books.cashCents, surplusCents: books.surplusCents, valueCents: books.valueCents, pendingCount: openDays(a),
    waitingCount: i.waitingCount,
  }
}
