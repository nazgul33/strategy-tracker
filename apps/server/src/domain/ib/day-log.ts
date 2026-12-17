import type { ISODate } from '@st/core'
import { IB_ENGINE_VERSION, tenthsText, type IbExplainStep } from '@st/strategies/infinite-buying'
import type { IbAssumedDayLine, IbOrdersEarly, IbOrdersView } from '@st/telegram/ib'
import type { IbAssumedDayView, IbAssumedRowView } from './assumed-views'
import type { IbParts } from './load'
import { loggedSeq } from './log-light'
import { orderDto, type IbOrderDto } from './order-wire'
import type { IbCycleRow, IbDayLogRow, IbFillRow, IbLogKind, IbRunRow, NewIbDayLog } from './repo-types'
import type { IbSplitBlockDto } from './split-block'
import type { IbAssumedSplitView } from './split-views'
import { cycleViews, type IbCycleView, type IbLaterSplit, type IbPlanView } from './view'

export type IbAssumedSplitDto = Omit<IbAssumedSplitView, 'avgBefore' | 'avg'> & { avgBefore: string | null; avg: string | null }
export type IbAssumedRowDto = Omit<IbAssumedRowView, 'price' | 'fillPrice'> & { price: string | null; fillPrice: string | null }
export type IbAssumedDayDto = Omit<IbAssumedDayView, 'close' | 'high' | 'rows' | 'book'> & {
  close: string | null; high: string | null; rows: IbAssumedRowDto[]; book: IbAssumedRowDto[]
}
export type IbPlanDto = Omit<IbPlanView, 'avg' | 'starPrice' | 'ref' | 'lastClose' | 'prevCloses' | 'orders' | 'assumedSplits' | 'assumedDays' | 'splitBlock' | 'closePendingDay'> & {
  avg: string | null; starPrice: string | null; ref: { price: string; source: string } | null; lastClose: string | null; prevCloses: string[]; orders: IbOrderDto[]
  assumedSplits: IbAssumedSplitDto[]; assumedDays: IbAssumedDayDto[]; splitBlock: IbSplitBlockDto | null; closePendingDay: IbAssumedDayDto | null
}
export interface IbLogDto {
  id: number; tradeDate: string; kind: IbLogKind; createdAt: string; engineVersion: number; state: object; orders: IbOrderDto[]; explain: IbExplainStep[]
  /** Whether the row may be replayed with the data stored now. */
  checkable: boolean
  /** The splits recorded after the row's cycle ended; the row is in the shares of its own day. */
  laterSplits: IbLaterSplit[]
}
/** `cycles` is `cycleViews`', ascending seq. */
export interface IbLogContext { cycles: readonly IbCycleView[]; runClosed: boolean }

export const logContextOf = (parts: IbParts): IbLogContext => ({ cycles: cycleViews(parts), runClosed: parts.run.status === 'closed' })

// Prices are bigints; the wire form writes them as decimal strings.
export const wire = (x: unknown): string => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

export const planDto = (plan: IbPlanView): IbPlanDto => JSON.parse(wire(plan))

/**
 * The cycle a log row belongs to: the one its state names (`cycleSeq`) when the run has it; a row that names none, or one the run does not
 * have, goes by its date: the last cycle that started on or before `tradeDate`, else the first.
 */
export const cycleOfLog = <C extends { startDate: string; seq: number }>(cycles: readonly C[], row: { tradeDate: string; cycleSeq: number | null }): C | undefined =>
  cycles.find((c) => c.seq === row.cycleSeq) ?? [...cycles].reverse().find((c) => c.startDate <= row.tradeDate) ?? cycles[0]

/**
 * Where a log row stands. It is checkable only in the latest cycle of a run that is not closed, and only when it was written by this engine:
 * an ended cycle stands on its own records, whatever the stored prices become, and says which splits came after it; a row of another engine
 * version was written under rules that no longer exist. Both say which splits came after the cycle.
 */
export function logStanding(r: Pick<IbDayLogRow, 'tradeDate' | 'engineVersion' | 'stateJson'>, ctx: IbLogContext): Pick<IbLogDto, 'checkable' | 'laterSplits'> {
  const cycle = cycleOfLog(ctx.cycles, { tradeDate: r.tradeDate, cycleSeq: loggedSeq(r.stateJson) })
  return { checkable: !ctx.runClosed && cycle?.ended === false && r.engineVersion === IB_ENGINE_VERSION, laterSplits: cycle?.laterSplits ?? [] }
}

export function logDto(r: IbDayLogRow, ctx: IbLogContext): IbLogDto {
  return {
    id: r.id, tradeDate: r.tradeDate, kind: r.kind, createdAt: r.createdAt, engineVersion: r.engineVersion,
    state: JSON.parse(r.stateJson), orders: JSON.parse(r.ordersJson), explain: JSON.parse(r.explainJson),
    ...logStanding(r, ctx),
  }
}

/**
 * The daily log row of a plan: the state without the orders and the explanation (the assumed splits, the assumed days and the day not
 * counted yet are part of it; `closePendingDay` and each day's `book` are left out), the orders, the explanation, and the engine version. `at`: the moment of writing, from the writer's clock; a
 * sent row's moment decides which stored candles belong to it, so the app's clock stamps it and not the database's.
 */
export function logRow(kind: IbLogKind, runId: number, cycleSeq: number, plan: IbPlanView, at?: number): NewIbDayLog {
  const { orders, explain, closePendingDay: _pending, ...state } = plan
  // An older plan handed in whole (a test's partial one) may have no days.
  const assumedDays = state.assumedDays?.map(({ book: _book, ...day }) => day)
  return {
    runId, tradeDate: plan.date, kind, stateJson: wire({ ...state, ...(assumedDays === undefined ? {} : { assumedDays }), cycleSeq }),
    ordersJson: wire(orders.map(orderDto)), explainJson: wire(explain),
    engineVersion: IB_ENGINE_VERSION, ...(at === undefined ? {} : { at }),
    ...(kind === 'morning' || kind === 'resend' || kind === 'provisional' ? { delivery: 'pending' as const } : {}),
  }
}

/**
 * Why a skipped row was written: the `blocked` of the plan state the row stores (`skippedDay` logs the plan it skipped on, and a plan
 * that is `split-expected` says so there). Null for a state that cannot be read.
 */
export function blockedOf(stateJson: string): unknown {
  try {
    return (JSON.parse(stateJson) as { blocked?: unknown } | null)?.blocked ?? null
  } catch {
    return null
  }
}

/** A clock's moment in whole epoch seconds: what a sent row is stamped with (`NewIbDayLog.at`). The real time when there is no injected clock. */
export const epochSeconds = (now?: () => Date): number => Math.floor((now ? now() : new Date()).getTime() / 1000)

/**
 * What a message says about the assumptions a plan stands on: its assumed splits and its assumed days. For a blocked plan too. A `no-close` day
 * whose early take-profit counts (an `assumed` entry of `plan.early` of its date, with a priced order) carries that sale.
 */
export function assumedLinesOf(
  plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays'> & Partial<Pick<IbPlanView, 'early'>>,
): Pick<IbOrdersView, 'assumedSplits' | 'assumedDays'> {
  const earlyOn = (d: IbAssumedDayView): IbAssumedDayLine['early'] => {
    const e = d.flag === 'no-close' ? plan.early?.find((x) => x.date === d.date && x.why === 'assumed') : undefined
    return e === undefined || e.order.price === null ? undefined : { shares: e.order.shares, price: BigInt(e.order.price), at: e.seen.at, session: e.seen.session }
  }
  return {
    assumedSplits: plan.assumedSplits.map((s) => ({ ...s })),
    assumedDays: plan.assumedDays.map((d) => {
      const early = earlyOn(d)
      return {
        date: d.date, close: d.close, high: d.high, flag: d.flag,
        rows: d.rows.map((r) => ({ side: r.side, type: r.type, kind: r.kind, price: r.price, shares: r.shares, outcome: r.outcome, fillPrice: r.fillPrice, place: r.place, seen: r.seen })),
        ...(early === undefined ? {} : { early }),
      }
    }),
  }
}

/** The shares of the take-profit fills booked dated `day`. */
export function bookedTakeProfitShares(fills: readonly Pick<IbFillRow, 'orderKind' | 'filledOn' | 'shares'>[], day: ISODate): number {
  return fills.reduce((sum, f) => (f.orderKind === 'take-profit' && f.filledOn === day ? sum + f.shares : sum), 0)
}

/**
 * What the message says of the plan's own day's take-profit, when the app has anything to say: `booked` when a take-profit fill is booked for the
 * day (`takeProfitBooked`, whatever `early` holds), else the early entry dated that day: `booked`, or `assumed` or `misfit` with its order, candle
 * and session. A `misfit` entry says its sale is not counted. `bookedShares`: the take-profit shares booked for the day
 * (`bookedTakeProfitShares`); a `booked` answer carries them when they are above 0.
 */
export function earlyOf(plan: Pick<IbPlanView, 'early' | 'date' | 'takeProfitBooked'>, bookedShares?: number): IbOrdersEarly | undefined {
  const booked: IbOrdersEarly = bookedShares !== undefined && bookedShares > 0 ? { why: 'booked', shares: bookedShares } : { why: 'booked' }
  if (plan.takeProfitBooked === true) return booked
  const e = plan.early.find((x) => x.date === plan.date)
  if (e === undefined) return undefined
  if (e.why === 'booked') return booked
  if (e.order.price !== null) return { why: e.why, shares: e.order.shares, price: BigInt(e.order.price), at: e.seen.at, session: e.seen.session }
  return undefined
}

/**
 * What the Telegram message shows. Only for a plan that is not blocked. `replacesSent`: orders went out for that day before, and these replace
 * them; `replacesProvisional`: the ones they replace were provisional (the last close stood in for the pre-market price), and the message says why.
 * `bookedShares`: the take-profit shares booked for the plan's day (`bookedTakeProfitShares`), handed to `earlyOf`.
 */
export function ordersViewOf(run: IbRunRow, cycle: IbCycleRow, plan: IbPlanView, replacesSent = false, replacesProvisional = false, bookedShares?: number): IbOrdersView {
  const { kind, ref, lastClose } = plan
  const early = earlyOf(plan, bookedShares)
  if (plan.blocked !== null || ref === null || lastClose === null || kind === 'held' || kind === 'cycle-ended') {
    throw new Error(`ib run ${run.id}: no orders to show for ${plan.date} (${plan.blocked ?? kind})`)
  }
  return {
    runId: run.id, name: run.name, ticker: run.ticker, date: plan.date, provisional: plan.provisional, cycleSeq: cycle.seq,
    kind, reverseDay: plan.reverseDay, reverseEnteredOn: plan.reverseEnteredOn, reverseReason: plan.reverseReason,
    t: plan.t, splits: cycle.splits, starPpm: plan.starPpm, starPrice: plan.starPrice, ref, lastClose,
    shares: plan.shares, avg: plan.avg, cashCents: plan.cashCents,
    orders: plan.orders.map((o) => ({ ...o, remarks: [...o.remarks] })), warnings: [...plan.warnings], replacesSent,
    ...(replacesProvisional ? { replacesProvisional } : {}),
    ...(early === undefined ? {} : { early }),
    ...(plan.splitMismatches.length === 0 ? {} : { splitMismatches: plan.splitMismatches.map((m) => ({ ...m })) }),
    ...(plan.reverseAboveTenths === (cycle.splits - 1) * 10 ? {} : { reverseAbove: tenthsText(plan.reverseAboveTenths) }),
    ...assumedLinesOf(plan),
  }
}
