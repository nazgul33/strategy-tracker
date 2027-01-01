import { isTradingDay, prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { IbAssumedOutcome, IbDayPlace, IbExplainStep, IbSeen, IbSession } from '@st/strategies/infinite-buying'
import { isSettled, type IbAssumedDay, type IbAssumedDayRow, type IbAssumedFlag, type IbAssumption } from './assumed'
import type { IbEarlyWhy } from './assumed-early'
import { cycleFillRows, type IbParts } from './load'
import { orderDto, type IbOrderDto } from './order-wire'
import type { IbCycleRow } from './repo-types'

/** Where the price of a take-profit was seen: the candle (its start as an ISO instant and its session) or the day's high. */
export type IbSeenView = { by: 'candle'; at: string; session: IbSession } | { by: 'day-high' }
/**
 * An order of the day next to what its day's close implies for it. `booked`: a booked take-profit fill stands in for the order.
 * `place`: where in its day an assumed fill is; `seen`: where a take-profit's price was seen. Both null for a row that is not assumed filled.
 */
export interface IbAssumedRowView {
  side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; remarks: string[]
  outcome: IbAssumedOutcome | 'booked'; fillPrice: bigint | null; feeCents: number | null; place: IbDayPlace | null; seen: IbSeenView | null
  /** An `uncertain` limit take-profit whose price the day's high reached (not while the order was live). */
  highReached: boolean
}

export const seenView = (seen: IbSeen | null): IbSeenView | null =>
  seen === null ? null : seen.by === 'day-high' ? seen : { by: 'candle', at: new Date(seen.startAt * 1000).toISOString(), session: seen.session }
/**
 * An assumed day as it is shown and logged: its prices, its flag and its rows in the stored order. A flagged day counts as nothing filled.
 * `book`: every order of the day with its outcome (`IbAssumedDay.book`); the log leaves it out.
 */
export interface IbAssumedDayView {
  date: ISODate; close: bigint | null; high: bigint | null; flag: IbAssumedFlag | null; open: boolean; rows: IbAssumedRowView[]; book: IbAssumedRowView[]
}

const rowView = ({ order: o, outcome, fillPrice, feeCents, place, seen, highReached }: IbAssumedDayRow): IbAssumedRowView => ({
  side: o.side, type: o.type, kind: o.kind, price: o.price, shares: o.shares, remarks: [...o.remarks], outcome, fillPrice, feeCents, place, seen: seenView(seen), highReached,
})

const dayView = (d: IbAssumedDay): IbAssumedDayView => ({
  date: d.date, close: d.close, high: d.high, flag: d.flag, open: d.open, rows: d.rows.map(rowView), book: d.book.map(rowView),
})

/**
 * The open assumed days and, when it is assumed, the trading day before `orderDate`; oldest first.
 * That day is listed with nothing assumed filled too, so the plan can say so; an older day that is not open is left out.
 */
export function assumedDayViews(a: IbAssumption, orderDate: ISODate): IbAssumedDayView[] {
  const yesterday = prevTradingDay(orderDate)
  return a.days.filter((d) => d.open || d.date === yesterday).map(dayView)
}

/**
 * An early day as the wire carries it: the take-profit order (wire form), where it was seen (a candle), where in its day the sale is and
 * `why`: `assumed` (it counts), `misfit` (its price was reached but the run's books do not hold with the sale) or `booked`.
 */
export interface IbEarlyView {
  date: ISODate; order: IbOrderDto; seen: Extract<IbSeenView, { by: 'candle' }>; place: 'before-close' | 'after-close'; why: IbEarlyWhy
}

export const earlyViews = (a: IbAssumption): IbEarlyView[] =>
  a.early.map((e) => ({
    date: e.date, order: orderDto(e.order), seen: { by: 'candle', at: new Date(e.seen.startAt * 1000).toISOString(), session: e.seen.session }, place: e.place, why: e.why,
  }))

/** What `planView` takes from an assumption for the plan of `orderDate`. */
export function assumedForPlan(a: IbAssumption, orderDate: ISODate): {
  assumedDays: IbAssumedDayView[]; notCountedYet: ISODate | null; early: IbEarlyView[]; closePendingDay: IbAssumedDayView | null; takeProfitBooked: boolean
} {
  return {
    assumedDays: assumedDayViews(a, orderDate), notCountedYet: a.notCountedYet, early: earlyViews(a),
    closePendingDay: a.closePending === null ? null : dayView(a.closePending), takeProfitBooked: a.takeProfitBookedOn,
  }
}

// As the engine's steps write a price: USD text, empty when there is none.
const usd = (v: bigint | null): string => (v === null ? '' : formatUsd(v))

/**
 * The steps that say what the plan's figures assume, day by day: one `assumed-day` step with the day's prices and how many of its rows
 * are filled, not filled, uncertain and not placed, then one step per filled row and per uncertain row, in the stored order.
 * A filled row's step also says where in its day the fill is (`place`) and where the price was seen (`seen`: `candle`, with the candle's
 * start `at` and its `session`, or `day-high`; empty for a row no take-profit judgement is about).
 * A flagged day has its day step only, with the flag and no count; an unflagged day's `flag` is empty. A `booked` row is a fact: it counts
 * in none of the numbers and has no step.
 */
export function assumedExplain(days: readonly IbAssumedDayView[]): IbExplainStep[] {
  const out: IbExplainStep[] = []
  for (const d of days) {
    const rows = d.flag === null ? d.rows : []
    const count = (outcome: IbAssumedOutcome): number => rows.filter((r) => r.outcome === outcome).length
    out.push({
      code: 'assumed-day',
      params: {
        date: d.date, close: usd(d.close), high: usd(d.high), filled: count('filled'), notFilled: count('not-filled'), uncertain: count('uncertain'),
        notPlaced: count('not-placed'), flag: d.flag ?? '',
      },
    })
    for (const r of rows) {
      if (r.outcome === 'filled') {
        out.push({
          code: 'assumed-fill',
          params: {
            date: d.date, side: r.side, type: r.type, kind: r.kind, shares: r.shares, price: usd(r.price), fillPrice: usd(r.fillPrice),
            place: r.place ?? '', seen: r.seen?.by ?? '', at: r.seen?.by === 'candle' ? r.seen.at : '', session: r.seen?.by === 'candle' ? r.seen.session : '',
          },
        })
      } else if (r.outcome === 'uncertain') {
        out.push({ code: 'assumed-uncertain', params: { date: d.date, kind: r.kind, shares: r.shares, price: usd(r.price), high: usd(d.high) } })
      }
    }
  }
  return out
}

/**
 * The unsettled days with a stored plan (a cancelled day has none) from the cycle's start (and assume_from) through today: what a typed fill would settle.
 * Oldest first; none for a cycle that is not the latest. `assumedFills` is the number of assumed fills of that day that count (none for a
 * flagged day), and null for a day whose close is not in yet: today before the order day moves on, and the day not counted yet.
 */
export function warnDays(parts: IbParts, cycle: IbCycleRow, a: IbAssumption, today: ISODate): { date: ISODate; assumedFills: number | null }[] {
  if (parts.cycles.at(-1)?.id !== cycle.id) return []
  const counted = new Map(a.days.map((d) => [d.date, d.fills.length]))
  return parts.plans
    .filter((s) => s.tradeDate >= cycle.startDate && s.tradeDate <= today && isTradingDay(s.tradeDate) && !isSettled(parts, s.tradeDate))
    .map((s) => ({ date: s.tradeDate, assumedFills: counted.get(s.tradeDate) ?? null }))
}

/**
 * The days of the latest cycle that would be assumed days but for their booked fills: trading days with a stored plan, from the cycle's start
 * and the run's `assume_from` (a run that assumes nothing has none), on or before today, with no mark and at least one booked fill that is
 * not a take-profit fill. `fillIds` are those fills' ids. Oldest first; none for a cycle that is not the latest.
 */
export function settledByFills(parts: IbParts, cycle: IbCycleRow, today: ISODate): { date: ISODate; fillIds: number[] }[] {
  const from = parts.run.assumeFrom
  if (from === null || parts.cycles.at(-1)?.id !== cycle.id) return []
  const marked = new Set(parts.settled.map((d) => d.tradeDate))
  const fills = cycleFillRows(parts, cycle).filter((f) => f.orderKind !== 'take-profit')
  return parts.plans
    .filter((s) => s.tradeDate >= cycle.startDate && s.tradeDate >= from && s.tradeDate <= today && isTradingDay(s.tradeDate) && !marked.has(s.tradeDate))
    .flatMap((s) => {
      const fillIds = fills.filter((f) => f.filledOn === s.tradeDate).map((f) => f.id)
      return fillIds.length === 0 ? [] : [{ date: s.tradeDate, fillIds }]
    })
}
