import { addDays } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibBooks, type IbBooks, type IbClose, type IbCorrection, type IbCycleParams, type IbFill, type IbHold, type IbPriceSplit } from '@st/strategies/infinite-buying'
import type { DayBar, PriceBarRepo, PriceSplitRepo, PriceSplitRow, SplitCalendarRepo } from '../repo-types'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbHoldRow, IbRepos, IbReverseChangeRow, IbRunRow, IbSettledDayRow } from './repo-types'
import { reverseScheduleOf } from './reverse-change'
import { storedDaysOf, type IbStoredDay } from './day-plan'
import { asOfDay, closedOnOf, type ClosedRun } from './closed'
import { assumedCorrections, priceSplitsOf, splitStates } from './splits'

/** A stored close with the day's high, null when no high is stored for that day. */
export interface IbStoredClose extends IbClose { high: bigint | null }
export interface IbParts {
  run: IbRunRow; cycles: IbCycleRow[]; fills: IbFillRow[]; corrections: IbCorrectionRow[]; holds: IbHoldRow[]; closes: IbStoredClose[]
  /** Every split recorded for the run's ticker. */
  priceSplits: PriceSplitRow[]
  /** The stored day plans from the latest cycle's start, ascending trade date; a cancelled day is not one of them. */
  plans: IbStoredDay[]
  /** The days with a cancel mark from the latest cycle's start: they have no orders for any reader. */
  cancelled: ISODate[]
  settled: IbSettledDayRow[]
  /** The order day: no day on or after it is assumed. */
  assumeBefore: ISODate
  /** The stored 30-minute candles of the trade dates of `plans` that are not settled and of `assumeBefore`, ascending start. */
  bars: DayBar[]
  /** The run's change rows (`ibReverseChangeRepo.listForRun`); absent: none. */
  reverseChanges?: IbReverseChangeRow[]
  /** The days from the latest cycle's start with a voided list (`ibDayPlanRepo.voidedDays`); absent: none. */
  voidedDays?: { tradeDate: ISODate; liveSince: number | null }[]
}
export interface IbLoadRepos
  extends Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibFillRepo' | 'ibCorrectionRepo' | 'ibHoldRepo' | 'ibRefPriceRepo' | 'ibDayLogRepo' | 'ibSettledDayRepo' | 'ibSettleRepo' | 'ibReverseChangeRepo' | 'ibDayPlanRepo' | 'ibDayCancelRepo'> {
  priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint; high: bigint | null }[]> }
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
  priceBarRepo: Pick<PriceBarRepo, 'barsOn'>
  /** Read for the plan only (`expectedSplitFor`), never by `loadIbParts`. */
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>
}
export interface IbSlice { cycle: IbCycleParams; fills: IbFill[]; corrections: IbCorrection[]; holds: IbHold[]; closes: IbClose[]; priceSplits: IbPriceSplit[] }

const CLOSES_LEAD_DAYS = 20

/** The first day whose stored closes a reader of the run reads: the lead before the run's first cycle (`undefined`: all of them, the run has no cycle). */
export const closesFromOf = (firstStart: ISODate | undefined): ISODate | undefined =>
  firstStart === undefined ? undefined : addDays(firstStart, -CLOSES_LEAD_DAYS)

/** The day hold of `day`: reason 'no-data' and from_date `day`. */
export const isDayHoldOf = (h: Pick<IbHoldRow, 'reason' | 'fromDate'>, day: ISODate): boolean => h.reason === 'no-data' && h.fromDate === day

/**
 * `readDay`: the order day the reader works with; the parts carry `asOfDay(run, readDay)` as `assumeBefore` (the day itself for a run that is
 * not closed). The day hold of that day is left out of the parts' holds: the plan of the order day shows its real block, and the hold counts
 * from the first replay past that day. A closed run with a close date keeps the closes and the candles dated on or before it.
 */
export async function loadIbParts(run: IbRunRow, repos: IbLoadRepos, readDay: ISODate): Promise<IbParts> {
  const assumeBefore = asOfDay(run, readDay)
  const closedOn = closedOnOf(run)
  const [cycles, fills, corrections, holds, priceSplits, settled, reverseChanges] = await Promise.all([
    repos.ibCycleRepo.listForRun(run.id), repos.ibFillRepo.listForRun(run.id), repos.ibCorrectionRepo.listForRun(run.id), repos.ibHoldRepo.listForRun(run.id),
    repos.priceSplitRepo.listForTicker(run.ticker), repos.ibSettledDayRepo.listForRun(run.id), repos.ibReverseChangeRepo.listForRun(run.id),
  ])
  const from = closesFromOf(cycles[0]?.startDate)
  const latest = cycles.at(-1)
  const [rows, partRows, marks, voidedDays] = await Promise.all([
    repos.priceHistoryRepo.listForTicker(run.ticker, from),
    latest === undefined ? [] : repos.ibDayPlanRepo.listFrom(run.id, latest.startDate),
    latest === undefined ? [] : repos.ibDayCancelRepo.listFrom(run.id, latest.startDate),
    latest === undefined ? [] : repos.ibDayPlanRepo.voidedDays(run.id, latest.startDate),
  ])
  const cancelled = marks.map((m) => m.tradeDate)
  const plans = storedDaysOf(partRows, cancelled)
  // The candles of every day a judgement may read: the planned days not settled, and the order day, in one read.
  const settledDays = new Set(settled.map((d) => d.tradeDate))
  const barDays = [...new Set([...plans.map((d) => d.tradeDate).filter((d) => !settledDays.has(d)), assumeBefore])].filter((d) => closedOn === null || d <= closedOn)
  const bars = await repos.priceBarRepo.barsOn(run.ticker, barDays)
  return {
    run, cycles, fills, corrections, holds: holds.filter((h) => !isDayHoldOf(h, assumeBefore)), closes: rows.filter((r) => closedOn === null || r.tradeDate <= closedOn).map((r) => ({ date: r.tradeDate, close: r.close, high: r.high })), priceSplits,
    plans, cancelled, settled, assumeBefore, bars, reverseChanges, voidedDays,
  }
}

/** The cycle's params; `reverse` only when the cycle opened with a value or has a change row (so a default cycle's params are as before). */
export const paramsOf = (c: IbCycleRow, changes?: readonly IbReverseChangeRow[]): IbCycleParams => {
  const reverse = reverseScheduleOf(c, changes)
  return {
    startDate: c.startDate, poolCents: c.poolCents, surplusCents: c.surplusCents, splits: c.splits, volatilityPpm: c.volatilityPpm,
    costPpm: c.costPpm,
    ...(reverse === undefined ? {} : { reverse }),
  }
}

const need = <T>(c: IbCorrectionRow, v: T | null): T => {
  if (v === null) throw new Error(`ib correction ${c.id} (${c.kind}) is missing a value`)
  return v
}

export function correctionOf(c: IbCorrectionRow): IbCorrection {
  switch (c.kind) {
    case 'split': return { id: c.id, kind: 'split', effectiveOn: c.effectiveOn, ratioNum: need(c, c.ratioNum), ratioDen: need(c, c.ratioDen) }
    case 'manual': return { id: c.id, kind: 'manual', effectiveOn: c.effectiveOn, shares: need(c, c.shares), avgPrice: need(c, c.avgPrice), ...(c.amountCents === null ? {} : { cashCents: c.amountCents }) }
    case 'cash': return { id: c.id, kind: 'cash', effectiveOn: c.effectiveOn, amountCents: need(c, c.amountCents) }
    case 'none': return { id: c.id, kind: 'none', effectiveOn: c.effectiveOn }
  }
}

const fillOf = (f: IbFillRow): IbFill => ({ id: f.id, side: f.side, shares: f.shares, price: f.price, feeCents: f.fee, filledOn: f.filledOn, place: f.dayPart })

/** The fill rows of one cycle: those booked after it opened (up to the next one's mark), ascending id as `parts.fills` is. */
export function cycleFillRows(parts: Pick<IbParts, 'cycles' | 'fills'>, cycle: IbCycleRow): IbFillRow[] {
  const next = parts.cycles.find((c) => c.seq === cycle.seq + 1)
  return parts.fills.filter((f) => f.id > cycle.openFillId && (next === undefined || f.id <= next.openFillId))
}

export const isLatestCycle = (parts: Pick<IbParts, 'cycles'>, cycle: IbCycleRow): boolean => parts.cycles.at(-1)?.id === cycle.id

type CyclesParts = Pick<IbParts, 'cycles' | 'fills' | 'reverseChanges'>

/** The books of `cycle` from its own booked fills and `corrections` (already the ones to count): the fills dated before `morning`, the corrections dated on or before it. */
export function booksOf(parts: CyclesParts, cycle: IbCycleRow, corrections: readonly IbCorrection[], morning: ISODate): IbBooks {
  return ibBooks(paramsOf(cycle, parts.reverseChanges), cycleFillRows(parts, cycle).map(fillOf), corrections, morning)
}

/** The kinds of correction a cycle can end on: a split rounding the shares down to none, a manual fix to none. */
export const endsCycle = (c: Pick<IbCorrectionRow, 'kind'>): boolean => c.kind === 'split' || c.kind === 'manual'

/**
 * Whether `cycle` held shares before `morning`: the books at `morning` of its own fills and of the corrections that belong to it and are dated
 * from its start to before `morning`. Works from the cycle's own rows alone (no slice), so `correctionCycleOf` can ask it.
 */
export function heldOnMorning(parts: CyclesParts, corrections: readonly IbCorrectionRow[], cycle: IbCycleRow, morning: ISODate): boolean {
  const own = corrections.filter((c) => c.effectiveOn >= cycle.startDate && c.effectiveOn < morning && correctionCycleOf(parts, corrections, c).id === cycle.id)
  return booksOf(parts, cycle, own.map(correctionOf), morning).shares > 0
}

/**
 * The cycle a correction row belongs to: the last one that had started on its date, except a `split` or `manual` dated a later cycle's start,
 * which belongs to the cycle before while that one held shares before it (the end rests on that correction).
 */
export function correctionCycleOf(parts: CyclesParts, corrections: readonly IbCorrectionRow[], c: IbCorrectionRow): IbCycleRow {
  let at = 0
  parts.cycles.forEach((x, i) => { if (x.startDate <= c.effectiveOn) at = i })
  const cycle = parts.cycles[at]!
  const before = parts.cycles[at - 1]
  if (before !== undefined && endsCycle(c) && c.effectiveOn === cycle.startDate && heldOnMorning(parts, corrections, before, c.effectiveOn)) return before
  return cycle
}

/**
 * What belongs to one cycle: the fills booked after it opened (up to the next one's mark) and the corrections that belong to it (`correctionCycleOf`).
 * The latest cycle also gets a computed split correction for every recorded split the run has not answered yet.
 * No assumed fill is in it: the books the app shows are `sliceOf`'s (`./slice`).
 * `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default.
 */
export function bookedSliceOf(
  parts: Pick<IbParts, 'cycles' | 'fills' | 'corrections' | 'holds' | 'closes' | 'priceSplits' | 'reverseChanges'> & { run: ClosedRun },
  cycle: IbCycleRow,
  corrections: readonly IbCorrectionRow[] = parts.corrections,
): IbSlice {
  const next = parts.cycles.find((c) => c.seq === cycle.seq + 1)
  const fills = cycleFillRows(parts, cycle)
  const stored = corrections
    .filter((c) => c.effectiveOn >= cycle.startDate && (next === undefined || c.effectiveOn <= next.startDate) && correctionCycleOf(parts, corrections, c).id === cycle.id)
    .map(correctionOf)
  const assumed = next === undefined ? assumedCorrections(splitStates(parts, corrections)) : []
  return {
    cycle: paramsOf(cycle, parts.reverseChanges), fills: fills.map(fillOf), corrections: [...stored, ...assumed], holds: parts.holds, closes: parts.closes,
    priceSplits: priceSplitsOf(parts.priceSplits, corrections, closedOnOf(parts.run)),
  }
}

export const lastFillId = (fills: readonly { id: number }[]): number => fills.reduce((m, f) => Math.max(m, f.id), 0)
