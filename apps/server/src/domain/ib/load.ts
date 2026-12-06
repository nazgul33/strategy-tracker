import { addDays } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { IbClose, IbCorrection, IbCycleParams, IbFill, IbHold, IbPriceSplit } from '@st/strategies/infinite-buying'
import type { DayBar, PriceBarRepo, PriceSplitRepo, PriceSplitRow, SplitCalendarRepo } from '../repo-types'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbHoldRow, IbRepos, IbReverseChangeRow, IbRunRow, IbSettledDayRow } from './repo-types'
import { reverseScheduleOf } from './reverse-change'
import { sentOrdersOf, type IbSentOrders } from './sent-orders'
import { assumedCorrections, priceSplitsOf, splitStates } from './splits'

export type { IbSentOrders }
/** A stored close with the day's high, null when no high is stored for that day. */
export interface IbStoredClose extends IbClose { high: bigint | null }
export interface IbParts {
  run: IbRunRow; cycles: IbCycleRow[]; fills: IbFillRow[]; corrections: IbCorrectionRow[]; holds: IbHoldRow[]; closes: IbStoredClose[]
  /** Every split recorded for the run's ticker. */
  priceSplits: PriceSplitRow[]
  /** Ascending trade date, from the latest cycle's start. */
  sent: IbSentOrders[]
  settled: IbSettledDayRow[]
  /** The order day: no day on or after it is assumed. */
  assumeBefore: ISODate
  /** The stored 30-minute candles of the trade dates of `sent` that are not settled and of `assumeBefore`, ascending start. */
  bars: DayBar[]
  /** The run's change rows (`ibReverseChangeRepo.listForRun`); absent: none. */
  reverseChanges?: IbReverseChangeRow[]
}
export interface IbLoadRepos
  extends Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibFillRepo' | 'ibCorrectionRepo' | 'ibHoldRepo' | 'ibRefPriceRepo' | 'ibDayLogRepo' | 'ibSettledDayRepo' | 'ibSettleRepo' | 'ibReverseChangeRepo'> {
  priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint; high: bigint | null }[]> }
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
  priceBarRepo: Pick<PriceBarRepo, 'barsOn'>
  /** Read for the plan only (`expectedSplitFor`), never by `loadIbParts`. */
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>
}
export interface IbSlice { cycle: IbCycleParams; fills: IbFill[]; corrections: IbCorrection[]; holds: IbHold[]; closes: IbClose[]; priceSplits: IbPriceSplit[] }

const CLOSES_LEAD_DAYS = 20

/** The day hold of `day`: reason 'no-data' and from_date `day`. */
export const isDayHoldOf = (h: Pick<IbHoldRow, 'reason' | 'fromDate'>, day: ISODate): boolean => h.reason === 'no-data' && h.fromDate === day

/**
 * `assumeBefore`: the order day the reader works with; it is carried in the parts as given. The day hold of that day is left out of the
 * parts' holds: the plan of the order day shows its real block, and the hold counts from the first replay past that day.
 */
export async function loadIbParts(run: IbRunRow, repos: IbLoadRepos, assumeBefore: ISODate): Promise<IbParts> {
  const [cycles, fills, corrections, holds, priceSplits, settled, reverseChanges] = await Promise.all([
    repos.ibCycleRepo.listForRun(run.id), repos.ibFillRepo.listForRun(run.id), repos.ibCorrectionRepo.listForRun(run.id), repos.ibHoldRepo.listForRun(run.id),
    repos.priceSplitRepo.listForTicker(run.ticker), repos.ibSettledDayRepo.listForRun(run.id), repos.ibReverseChangeRepo.listForRun(run.id),
  ])
  const from = cycles[0] ? addDays(cycles[0].startDate, -CLOSES_LEAD_DAYS) : undefined
  const latest = cycles.at(-1)
  const [rows, sentRows] = await Promise.all([
    repos.priceHistoryRepo.listForTicker(run.ticker, from), latest === undefined ? [] : repos.ibDayLogRepo.listSent(run.id, latest.startDate),
  ])
  const sent = sentOrdersOf(sentRows)
  // The candles of every day a judgement may read: the sent days not settled, and the order day, in one read.
  const settledDays = new Set(settled.map((d) => d.tradeDate))
  const barDays = [...new Set([...sent.map((d) => d.tradeDate).filter((d) => !settledDays.has(d)), assumeBefore])]
  const bars = await repos.priceBarRepo.barsOn(run.ticker, barDays)
  return {
    run, cycles, fills, corrections, holds: holds.filter((h) => !isDayHoldOf(h, assumeBefore)), closes: rows.map((r) => ({ date: r.tradeDate, close: r.close, high: r.high })), priceSplits,
    sent, settled, assumeBefore, bars, reverseChanges,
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

/**
 * What belongs to one cycle: the fills booked after it opened (up to the next one's mark) and the corrections dated within it.
 * The latest cycle also gets a computed split correction for every recorded split the run has not answered yet.
 * No assumed fill is in it: the books the app shows are `sliceOf`'s (`./slice`).
 * `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default.
 */
export function bookedSliceOf(
  parts: Pick<IbParts, 'cycles' | 'fills' | 'corrections' | 'holds' | 'closes' | 'priceSplits' | 'reverseChanges'>,
  cycle: IbCycleRow,
  corrections: readonly IbCorrectionRow[] = parts.corrections,
): IbSlice {
  const next = parts.cycles.find((c) => c.seq === cycle.seq + 1)
  const fills = cycleFillRows(parts, cycle)
  const stored = corrections.filter((c) => c.effectiveOn >= cycle.startDate && (next === undefined || c.effectiveOn < next.startDate)).map(correctionOf)
  const assumed = next === undefined ? assumedCorrections(splitStates(parts, corrections)) : []
  return {
    cycle: paramsOf(cycle, parts.reverseChanges), fills: fills.map(fillOf), corrections: [...stored, ...assumed], holds: parts.holds, closes: parts.closes,
    priceSplits: priceSplitsOf(parts.priceSplits, corrections),
  }
}

export const lastFillId = (fills: readonly { id: number }[]): number => fills.reduce((m, f) => Math.max(m, f.id), 0)
