import type { ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import { prevTradingDay } from '@st/calendar'
import {
  formatT, ibBooks, ibBudgetCents, ibCloseAt, ibPlan, splitBand,
  type IbDayKind, type IbExplainStep, type IbMode, type IbMorning, type IbOrder, type IbRef, type IbSettings, type IbShaping, type IbWarning,
} from '@st/strategies/infinite-buying'
import type { RunStatus } from '../repo-types'
import { assumption, countedFillsOf, type IbAssumption } from './assumed'
import { assumedExplain, assumedForPlan, warnDays, type IbAssumedDayView, type IbEarlyView } from './assumed-views'
import type { IbExpectedSplit } from './expected-split'
import { paramsOf, type IbParts } from './load'
import type { IbCycleRow, IbRefPriceRow, IbRunRow } from './repo-types'
import { fillDay, orderDay, type NyNow } from './order-day'
import { orderDto, sameOrders } from './order-wire'
import { reverseView, type IbReverseView } from './reverse-view'
import { sliceOf } from './slice'
import { assumedSplitViews, type IbAssumedSplitView } from './split-views'

export interface IbRunView {
  id: number; name: string; ticker: string; status: RunStatus; costPpm: number; createdAt: string
  holdReason: 'split-suspected' | null; settings: IbSettings
  /** The first day the run assumes fills for; null: it assumes none. */
  assumeFrom: ISODate | null
}
export interface IbPlanView {
  date: ISODate; provisional: boolean; blocked: 'paused' | 'split-expected' | 'no-close' | 'no-funds' | 'unsettled' | null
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
  /**
   * The days whose take-profit alone is assumed from the candles before their close is counted. The run's books count a `why: 'assumed'` one at once;
   * the plan's figures count only one dated before the plan's day (the order day's own early fill counts from the next morning).
   */
  early: IbEarlyView[]
  /** The calendar entry no answer covers yet: the plan is `split-expected` while it is set (and the run is not paused). */
  expectedSplit: IbExpectedSplit | null
  /** The threshold, in tenths, the plan's morning used (resolved: never null). Logged with the state. */
  reverseAboveTenths: number
  /** Whether the price trigger applied to the plan's morning. Logged with the state. */
  reverseOnPrice: boolean
}
export interface IbLaterSplit { effectiveOn: ISODate; ratioNum: number; ratioDen: number }
export interface IbCycleView {
  id: number; seq: number; startDate: ISODate; endDate: ISODate | null; poolCents: number; surplusCents: number; splits: number; volatilityPpm: number
  costPpm: number; feesCents: number; realizedCents: number; ended: boolean
  /** The recorded splits dated after `endDate`, oldest first: an ended cycle's figures are in the shares of its own days. None for the open cycle. */
  laterSplits: IbLaterSplit[]
}
export interface IbBooksView {
  shares: number; avg: bigint | null; cashCents: number; surplusCents: number; evalCents: number | null; valueCents: number | null
  /** The fees of the booked fills of every cycle and of the assumed fills that count (the early take-profits included). */
  runFeesCents: number
}
export interface IbSplitHoldView {
  prevDate: ISODate | null; prevClose: bigint | null; lastDate: ISODate | null; lastClose: bigint | null
  suggested: { ratioNum: number; ratioDen: number } | null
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
  /** The reverse threshold on the order day, and the change that waits to apply (`reverseView`). */
  reverse: IbReverseView
}
export interface IbRunSummary extends IbRunView {
  cycleSeq: number; kind: IbDayKind; reverseDay: number; t: string; shares: number; cashCents: number; surplusCents: number; valueCents: number | null
  pendingCount: number
  /** The run's waiting screenshot rows. */
  waitingCount: number
}

export function runView(r: IbRunRow): IbRunView {
  return {
    id: r.id, name: r.name, ticker: r.ticker, status: r.status, costPpm: r.costPpm, createdAt: r.createdAt, holdReason: r.holdReason, assumeFrom: r.assumeFrom,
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
 * `waiting` is `ensureCycle`'s: an ended cycle is then `unsettled` (its end rests on an assumption), not short of funds.
 * `assumedSplits` is `assumedSplitViews`' and is kept on a blocked plan too.
 * `assumedDays`, `notCountedYet` and `early` are `assumedForPlan`'s: they are kept on a blocked plan too, and the steps that explain the days
 * come before the plan's own, which a blocked plan does not have. All four are required: a caller that has none passes none, on purpose.
 * `expectedSplit` is `expectedSplitFor`'s, required for the same reason: a plan read back as it was logged passes none. With one, a plan
 * that is not `paused` is `split-expected` and has no orders, whatever the closes and the cycle say.
 */
export function planView(i: {
  run: IbRunRow; cycle: IbCycleRow; morning: IbMorning; storedRef: IbRefPriceRow | null; date?: ISODate; waiting?: boolean
  assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[]; notCountedYet: ISODate | null; early: IbEarlyView[]; expectedSplit: IbExpectedSplit | null
}): IbPlanView {
  const { run, cycle, morning: m, storedRef } = i
  const lastClose = m.lastClose
  const { assumedDays } = i
  const assumedSteps = assumedExplain(assumedDays)
  const base: IbPlanView = {
    date: i.date ?? m.date, provisional: false, blocked: null, kind: m.kind, mode: m.mode, reverseDay: m.reverseDay, reverseEnteredOn: m.reverseEnteredOn,
    reverseReason: m.reverseReason, t: formatT(m.t), shares: m.books.shares, avg: m.books.shares > 0 ? m.books.avg : null,
    cashCents: m.books.cashCents, budgetCents: ibBudgetCents(m.books.cashCents, m.t, cycle.splits), buyAmountCents: 0, starPrice: null,
    starPpm: null, ref: null, lastClose, prevCloses: m.prevCloses, orders: [], warnings: m.warnings, explain: assumedSteps,
    assumedSplits: i.assumedSplits, assumedDays, notCountedYet: i.notCountedYet, early: i.early, expectedSplit: i.expectedSplit,
    reverseAboveTenths: m.reverseAboveTenths ?? (cycle.splits - 1) * 10, reverseOnPrice: m.reverseOnPrice,
  }
  if (run.status !== 'active' || m.kind === 'held') return { ...base, blocked: 'paused' }
  if (i.expectedSplit !== null) return { ...base, blocked: 'split-expected' }
  if (m.kind === 'cycle-ended') return { ...base, blocked: i.waiting ? 'unsettled' : 'no-funds' }
  if (lastClose === null) return { ...base, blocked: 'no-close' }
  const ref: IbRef = storedRef ? { price: storedRef.price, source: storedRef.source } : { price: lastClose, source: 'provisional-close' }
  // `ibPlan` reads the threshold from the morning (`m.reverseAboveTenths`), never from `cycle.reverse`: only the replay calls `reverseAboveOn`.
  const plan = ibPlan(m, { cycle: paramsOf(cycle), ref, shaping: shapingOf(run), costPpm: cycle.costPpm })
  return {
    ...base, provisional: storedRef === null, ref, buyAmountCents: plan.buyAmountCents, starPrice: plan.starPrice, starPpm: plan.starPpm,
    orders: plan.orders, warnings: plan.warnings, explain: [...assumedSteps, ...plan.explain],
  }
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

/** Whatever the source: the provider's and the owner's alike changed the share count after `day`. */
function splitsAfter(parts: IbParts, day: ISODate): IbLaterSplit[] {
  return parts.priceSplits
    .filter((s) => s.effectiveOn > day)
    .sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    .map((s) => ({ effectiveOn: s.effectiveOn, ratioNum: s.numerator, ratioDen: s.denominator }))
}

/** Read from the cycle's own fills and corrections, never from a stored close: an ended cycle's figures do not move when prices are rewritten. */
function cycleViewOf(parts: IbParts, c: IbCycleRow): IbCycleView {
  const slice = sliceOf(parts, c)
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  const ended = parts.cycles.at(-1)?.id !== c.id
  const lastFill = slice.fills.reduce<ISODate>((d, f) => (f.filledOn > d ? f.filledOn : d), c.startDate)
  return {
    id: c.id, seq: c.seq, startDate: c.startDate, endDate: ended ? lastFill : null, poolCents: c.poolCents, surplusCents: c.surplusCents, splits: c.splits,
    volatilityPpm: c.volatilityPpm, costPpm: c.costPpm, feesCents: b.feesCents, realizedCents: b.realizedCents, ended,
    laterSplits: ended ? splitsAfter(parts, lastFill) : [],
  }
}

/** Ascending seq. */
export function cycleViews(parts: IbParts): IbCycleView[] {
  return parts.cycles.map((c) => cycleViewOf(parts, c))
}

function splitHoldView(parts: IbParts): IbSplitHoldView | null {
  if (parts.run.holdReason === null) return null
  const hold = parts.holds.filter((h) => h.toDate === null && h.reason === 'split-suspected').at(-1)
  if (!hold) return { prevDate: null, prevClose: null, lastDate: null, lastClose: null, suggested: null }
  const lastDate = prevTradingDay(hold.fromDate)
  const prevDate = prevTradingDay(lastDate)
  const closeOn = (d: ISODate) => parts.closes.find((c) => c.date === d)?.close ?? null
  const prevClose = closeOn(prevDate)
  const lastClose = closeOn(lastDate)
  return { prevDate, prevClose, lastDate, lastClose, suggested: prevClose === null || lastClose === null ? null : splitBand(prevClose, lastClose) }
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
  parts: IbParts; cycle: IbCycleRow; morning: IbMorning; storedRef: IbRefPriceRow | null; now: NyNow; waiting?: boolean; waitingCount: number
  expectedSplit: IbExpectedSplit | null
}): IbRunDetail {
  const { parts, cycle } = i
  const last = newestClose(parts)
  const target = orderDay(i.now)
  const a = assumption(parts, cycle)
  const plan = planView({
    run: parts.run, cycle, morning: i.morning, storedRef: i.storedRef, date: target, waiting: i.waiting,
    assumedSplits: assumedSplitViews(parts, cycle), ...assumedForPlan(a, target), expectedSplit: i.expectedSplit,
  })
  return {
    run: runView(parts.run), today: i.now.today, nowTime: i.now.time, fillDate: fillDay(i.now), lastClose: last, cycle: cycleViewOf(parts, cycle),
    books: booksView(parts, cycle, i.morning.date, a), plan, splitHold: splitHoldView(parts),
    pendingCount: openDays(a), waitingCount: i.waitingCount, sent: sentAgainst(parts, plan), warnDays: warnDays(parts, cycle, a, i.now.today),
    reverse: reverseView(parts, cycle, target, i.morning.kind === 'cycle-ended' && !i.waiting),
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
