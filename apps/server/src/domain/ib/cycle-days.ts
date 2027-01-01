import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibBooksStepper, type IbDayKind } from '@st/strategies/infinite-buying'
import { assumption, countedFillsOf, type IbAssumedFlag, type IbAssumption } from './assumed'
import { assumedDayViews, earlyViews, type IbSeenView } from './assumed-views'
import { cycleOfLog } from './day-log'
import { dayPrices } from './day-judgement'
import type { IbStoredDay } from './day-plan'
import { filledOf, type IbDayFilled } from './day-filled'
import { bookedSliceOf, isLatestCycle, type IbParts, type IbSlice } from './load'
import type { IbCycleRow, IbLogKind, IbLogLight, IbPlanPartName, IbPlanPriceSource } from './repo-types'
import { isNoticeKind, isSentKind } from './sent-orders'
import { closedOnOf } from './closed'
import { priceSplitsOf } from './splits'
import { cycleViews, type IbCycleView } from './view'

export interface IbRunDayFilled {
  /** The cycle's booked fills dated that day; null when none. */
  booked: { bought: number; sold: number } | null
  /** Latest cycle, an open assumed day: `filledOf` its view; null otherwise. */
  assumed: IbDayFilled | null
  /** That day's flag. */
  flag: IbAssumedFlag | null
  /** An early take-profit of the day with why 'assumed'. */
  early: { shares: number; seen: IbSeenView } | null
  notCountedYet: boolean
  /** The latest cycle's order day (the day the parts were loaded for) with a stored part and no cancel mark: the orders are out and nothing has filled yet. */
  orderDay: boolean
}
/** A stored part of the day's orders: when it was fixed (epoch seconds) and the price it was planned on, null for a part without one. */
export interface IbRunDaySent { part: IbPlanPartName; at: number; price: bigint | null; source: IbPlanPriceSource | null }
/** What is stored of the run's days from the shown cycle's start: the days of `plans` keep the cancelled ones, whose dates `cancelled` holds. */
export interface IbCycleStored { plans: readonly IbStoredDay[]; cancelled: readonly ISODate[] }
export interface IbRunDay {
  date: ISODate; cycleSeq: number
  headKind: IbLogKind | null; kind: IbDayKind | null; reverseDay: number | null; t: string | null
  /** The close part's price, else the limit part's, else the head row's. */
  refPrice: bigint | null; refSource: IbPlanPriceSource | IbLogLight['refSource']; close: bigint | null
  /** The parts of the day's stored orders, `limit` first; none for a day nothing was fixed for. */
  sent: IbRunDaySent[]
  /** The day has its cancel mark, by a split or by the owner's pause: the orders `sent` lists are void. */
  cancelled: boolean
  filled: IbRunDayFilled
  /** The books of the next trading morning. */
  shares: number; avg: bigint | null; cashCents: number
}
export interface IbRunCycle extends IbCycleView { days: number; highestT: string | null; reverseDays: number }

/** The newest `morning` or `resend` row, else the newest row that is no notice (`isNoticeKind`), else the newest row; null for none. */
export function headOf<R extends { id: number; kind: IbLogKind }>(rows: readonly R[]): R | null {
  const newest = (list: readonly R[]): R | null => list.reduce<R | null>((m, r) => (m === null || r.id > m.id ? r : m), null)
  return newest(rows.filter((r) => isSentKind(r.kind))) ?? newest(rows.filter((r) => !isNoticeKind(r.kind))) ?? newest(rows)
}

/** Whether a day's stored parts are the cycle's: by the number they name, as a log row is placed (`cycleOfLog`). */
export const isCycleDay = (parts: Pick<IbParts, 'cycles'>, day: Pick<IbStoredDay, 'tradeDate' | 'cycleSeq'>, cycle: IbCycleRow): boolean =>
  cycleOfLog(parts.cycles, day)?.seq === cycle.seq

const sentOfDay = (day: IbStoredDay | undefined): IbRunDaySent[] =>
  (['limit', 'close'] as const).flatMap((part) => {
    const stored = day?.[part]
    return stored ? [{ part, at: stored.fixedAt, price: stored.price?.price ?? null, source: stored.price?.source ?? null }] : []
  })

const lightsOfCycle = (parts: IbParts, lights: readonly IbLogLight[], cycle: IbCycleRow): IbLogLight[] =>
  lights.filter((l) => cycleOfLog(parts.cycles, l)?.seq === cycle.seq)

/** The trade dates of the cycle: its log rows (`cycleOfLog`) and its own fills (`bookedSliceOf`), ascending. */
export function cycleDates(parts: IbParts, lights: readonly IbLogLight[], cycle: IbCycleRow): ISODate[] {
  const dates = new Set<ISODate>(lightsOfCycle(parts, lights, cycle).map((l) => l.tradeDate))
  for (const f of bookedSliceOf(parts, cycle).fills) dates.add(f.filledOn)
  return [...dates].sort()
}

const groupByDate = <T extends { tradeDate: ISODate }>(rows: readonly T[]): Map<ISODate, T[]> => {
  const out = new Map<ISODate, T[]>()
  for (const r of rows) out.set(r.tradeDate, [...(out.get(r.tradeDate) ?? []), r])
  return out
}

/** A T as text ('12.345', three decimals) in thousandths; null for any other text. */
function thousandths(t: string): number | null {
  const m = /^(\d+)\.(\d{3})$/.exec(t)
  return m === null ? null : Number(m[1]) * 1000 + Number(m[2])
}

/** Newest cycle first. Uses no close. `lockedLatest`: the latest cycle's newest settle record says an accepted write ended it (`cycleViews`). */
export function cycleList(parts: IbParts, lights: readonly IbLogLight[], lockedLatest = false): IbRunCycle[] {
  return cycleViews(parts, lockedLatest).map((view): IbRunCycle => {
    const cycle = parts.cycles.find((c) => c.seq === view.seq)!
    const heads = [...groupByDate(lightsOfCycle(parts, lights, cycle)).values()].map((rows) => headOf(rows)!)
    let highest: { text: string; value: number } | null = null
    for (const h of heads) {
      const value = h.t === null ? null : thousandths(h.t)
      if (h.t !== null && value !== null && (highest === null || value > highest.value)) highest = { text: h.t, value }
    }
    return {
      ...view, days: cycleDates(parts, lights, cycle).length, highestT: highest?.text ?? null,
      reverseDays: heads.filter((h) => h.stateKind === 'reverse').length,
    }
  }).reverse()
}

/** The assumption's day views and early entries by date, built once; null for a cycle that is not the latest. */
function assumedByDate(a: IbAssumption | null): ((date: ISODate) => Omit<IbRunDayFilled, 'booked' | 'orderDay'>) {
  if (a === null) return () => ({ assumed: null, flag: null, early: null, notCountedYet: false })
  const days = new Map(a.days.map((d) => [d.date, d]))
  const last = a.days.at(-1)
  // Only open days are used, and every open day is listed whatever the order date.
  const views = new Map((last === undefined ? [] : assumedDayViews(a, nextTradingDay(last.date))).map((v) => [v.date, v]))
  const early = new Map(earlyViews(a).filter((e) => e.why === 'assumed').map((e) => [e.date, e]))
  return (date) => {
    const view = views.get(date)
    const e = early.get(date)
    return {
      assumed: view?.open ? filledOf(view) : null, flag: days.get(date)?.flag ?? null,
      early: e === undefined ? null : { shares: e.order.shares, seen: e.seen }, notCountedYet: a.notCountedYet === date,
    }
  }
}

function bookedOf(slice: IbSlice, date: ISODate): IbRunDayFilled['booked'] {
  const fills = slice.fills.filter((f) => f.filledOn === date)
  if (fills.length === 0) return null
  const shares = (side: 'buy' | 'sell'): number => fills.filter((f) => f.side === side).reduce((n, f) => n + f.shares, 0)
  return { bought: shares('buy'), sold: shares('sell') }
}

/**
 * Newest day first. The books of a day are the next trading morning's: the booked fills and corrections of the cycle and, for the latest
 * cycle, the assumed fills that count. The close of the latest cycle's day is the stored one in the day's own basis; an ended cycle reads
 * no stored close: its close is the `lastClose` the next trading day's head row logged, empty when that day has no row. That figure is in
 * the next morning's share basis, which differs from the day's own when a split takes effect that morning. For an ended
 * cycle's day that is not a trading day (a fill dated on a weekend), the next trading day is the Monday, so its close is the previous trading
 * day's.
 * `stored`: what was sent, and when, and whether it was cancelled. A day of two cycles has its parts, and their mark, in one of them
 * (`isCycleDay`). `parts.plans` is not it: it starts at the latest cycle and leaves cancelled days out, which is what the assumption reads.
 */
export function cycleDays(parts: IbParts, lights: readonly IbLogLight[], stored: IbCycleStored, cycle: IbCycleRow): IbRunDay[] {
  const latest = isLatestCycle(parts, cycle)
  const a = latest ? assumption(parts, cycle) : null
  const booked = bookedSliceOf(parts, cycle)
  const slice: IbSlice = a === null ? booked : { ...booked, fills: [...booked.fills, ...countedFillsOf(a)] }
  const assumedAt = assumedByDate(a)
  const books = ibBooksStepper(slice.cycle, slice.fills, slice.corrections)
  const rowsOf = groupByDate(lights)
  const closes = new Map(parts.closes.map((c) => [c.date, c]))
  const plans = new Map(stored.plans.map((d) => [d.tradeDate, d]))
  const cancelled = new Set(stored.cancelled)
  const priceSplits = priceSplitsOf(parts.priceSplits, parts.corrections, closedOnOf(parts.run))
  const heads = new Map<ISODate, IbLogLight | null>()
  const headAt = (date: ISODate): IbLogLight | null => {
    if (!heads.has(date)) heads.set(date, headOf(rowsOf.get(date) ?? []))
    return heads.get(date)!
  }
  const days = cycleDates(parts, lights, cycle).map((date): IbRunDay => {
    const rows = lightsOfCycle(parts, rowsOf.get(date) ?? [], cycle)
    const head = headOf(rows)
    const b = books(nextTradingDay(date))
    const kept = plans.get(date)
    const own = kept !== undefined && isCycleDay(parts, kept, cycle) ? kept : undefined
    const sent = sentOfDay(own)
    const priced = own?.close?.price ?? own?.limit?.price
    // The mark is the run's day's: a cycle whose day has another cycle's parts does not have it.
    const isCancelled = cancelled.has(date) && (kept === undefined || own !== undefined)
    return {
      date, cycleSeq: cycle.seq, headKind: head?.kind ?? null, kind: head?.stateKind ?? null, reverseDay: head?.reverseDay ?? null, t: head?.t ?? null,
      refPrice: priced ? priced.price : head?.refPrice ?? null, refSource: priced ? priced.source : head?.refSource ?? null,
      close: latest ? dayPrices(date, closes.get(date), priceSplits).close : headAt(nextTradingDay(date))?.lastClose ?? null,
      sent, cancelled: isCancelled,
      filled: { booked: bookedOf(booked, date), ...assumedAt(date), orderDay: latest && date === parts.assumeBefore && sent.length > 0 && !isCancelled },
      shares: b.shares, avg: b.shares > 0 ? b.avg : null, cashCents: b.cashCents,
    }
  })
  return days.reverse()
}
