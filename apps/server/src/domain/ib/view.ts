import type { ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import { prevTradingDay } from '@st/calendar'
import { formatT, ibBooks, ibCloseAt, splitBand, type IbMorning } from '@st/strategies/infinite-buying'
import { assumption, countedFillsOf, type IbAssumption } from './assumed'
import { settledByFills, warnDays } from './assumed-views'
import { cashLanding } from './cash-rule'
import { asOfDay, closedOnOf } from './closed'
import { dayAgainst, fixedDayOf } from './day-plan'
import { endedNow } from './entry'
import type { IbExpectedSplit } from './expected-split'
import type { IbParts } from './load'
import type { IbCycleRow, IbDayCancelRow, IbDayPartRow, IbRefPriceRow, IbRunRow, IbSettleRow } from './repo-types'
import { fillDay, orderDay, type NyNow } from './order-day'
import { reverseView } from './reverse-view'
import { lastSettleView } from './settle-undo'
import { sliceOf } from './slice'
import { holdSplitOn, openSplitHold } from './split-hold-rule'
import type { IbSplitBlock } from './split-block'
import { planFor } from './view-plan'
import { cycleViewOf } from './view-cycles'
import type { IbBooksView, IbPlanView, IbRunDetail, IbRunSummary, IbRunView, IbSplitHoldView } from './view-types'

export { cycleViews, type IbCycleView, type IbLaterSplit } from './view-cycles'
export { planFor, planView, type IbPlanSite } from './view-plan'
export type { IbBooksView, IbFixedDay, IbFixedPart, IbPlanView, IbRunDetail, IbRunSummary, IbRunView, IbSplitHoldView } from './view-types'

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
 * How the stored orders of the plan's day stand to the plan's orders: `none` with no stored plan for that day (a cancelled day has none).
 * `same`: every fixed part has the plan's orders of that part (`dayAgainst`) and the day is of the latest cycle; else `differs`, so a part that
 * cannot be read differs, and a part with orders differs from a blocked plan, which has none.
 */
export function sentAgainst(parts: IbParts, plan: Pick<IbPlanView, 'date' | 'orders'>): 'none' | 'same' | 'differs' {
  const day = parts.plans.find((s) => s.tradeDate === plan.date)
  if (day === undefined) return 'none'
  const sameCycle = day.cycleSeq === null || day.cycleSeq === parts.cycles.at(-1)?.seq
  return sameCycle && dayAgainst(day, plan.orders).length === 0 ? 'same' : 'differs'
}

export function buildIbDetail(i: {
  parts: IbParts; cycle: IbCycleRow; morning: IbMorning; storedRef: IbRefPriceRow | null; now: NyNow; waiting?: boolean; waitingClose?: ISODate | null; waitingCount: number
  expectedSplit: IbExpectedSplit | null; splitBlock: IbSplitBlock | null; /** `readForPlan`'s; absent: none pending. */ splitPending?: boolean
  /** The latest cycle's newest settle record; absent: none. */ settle?: IbSettleRow | null
  /** `dayDelivery(...).undelivered` of the plan's day; absent: false. */ undelivered?: boolean
  /** `readForPlan`'s; absent: no cancel mark. */ cancelled?: boolean
  /** The part rows and the cancel mark of the order day; absent: nothing fixed. */ stored?: { rows: readonly IbDayPartRow[]; cancel: IbDayCancelRow | null }
}): IbRunDetail {
  const { parts, cycle } = i
  const last = newestClose(parts)
  const target = asOfDay(parts.run, orderDay(i.now))
  // A closed run judges its days, and offers its fill date, as of its close date; the wire `today` and `nowTime` stay the clock's.
  const closedOn = closedOnOf(parts.run)
  const earlier = (day: ISODate): ISODate => (closedOn !== null && closedOn < day ? closedOn : day)
  const judged = earlier(i.now.today)
  // The fill dialog's default date is not before the latest cycle's start (`landing` refuses an earlier date `ib-cycle-closed`), unless that
  // start is after the day judged (a cycle that opens tomorrow after a sell-out): a date in the future is refused too.
  const cycleStart = parts.cycles.at(-1)!.startDate
  const defaultDay = earlier(fillDay(i.now))
  const fillDate = cycleStart <= judged && defaultDay < cycleStart ? cycleStart : defaultDay
  // The newest close (up to the close date for a closed run), in the share basis of the plan's morning, which `books.evalCents` values the holding at; for every run (a later split is never applied to a closed run).
  const lastClose = last !== null ? { date: last.date, close: ibCloseAt(last, sliceOf(parts, cycle).priceSplits, i.morning.date) } : null
  const a = assumption(parts, cycle)
  const plan = planFor(parts, cycle, i.morning, {
    storedRef: i.storedRef, date: target, waiting: i.waiting, waitingClose: i.waitingClose, expectedSplit: i.expectedSplit, splitBlock: i.splitBlock,
    splitPending: i.splitPending, cancelled: i.cancelled, assumed: { days: a, on: target },
  })
  // held against the plan only for an active run, as `dayChange` does
  const fixed = i.stored === undefined ? null
    : fixedDayOf(i.stored.rows, i.stored.cancel, plan.date, parts.run.status === 'active' ? { plan, cycleSeq: cycle.seq } : null)
  return {
    run: runView(parts.run), today: i.now.today, nowTime: i.now.time, fillDate, lastClose, cycle: cycleViewOf(parts, cycle),
    books: booksView(parts, cycle, i.morning.date, a), plan, splitHold: splitHoldView(parts),
    pendingCount: openDays(a), waitingCount: i.waitingCount, sent: fixed !== null && fixed.differs.length > 0 ? 'differs' : sentAgainst(parts, plan), fixed, warnDays: warnDays(parts, cycle, a, judged),
    settledByFills: settledByFills(parts, cycle, judged),
    reverse: reverseView(parts, cycle, target, endedNow(i.morning, i.waiting ?? false, i.settle ?? null)),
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
