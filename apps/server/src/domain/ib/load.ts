import { addDays } from '@st/calendar'
import type { IbClose, IbCorrection, IbCycleParams, IbFill, IbHold, IbPriceSplit } from '@st/strategies/infinite-buying'
import type { PriceSplitRepo, PriceSplitRow } from '../repo-types'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbHoldRow, IbRepos, IbRunRow } from './repo-types'
import { assumedCorrections, priceSplitsOf, splitStates } from './splits'

export interface IbParts {
  run: IbRunRow; cycles: IbCycleRow[]; fills: IbFillRow[]; corrections: IbCorrectionRow[]; holds: IbHoldRow[]; closes: IbClose[]
  /** Every split recorded for the run's ticker. */
  priceSplits: PriceSplitRow[]
}
export interface IbLoadRepos extends Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibFillRepo' | 'ibCorrectionRepo' | 'ibHoldRepo' | 'ibRefPriceRepo' | 'ibDayLogRepo'> {
  priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint }[]> }
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
}
export interface IbSlice { cycle: IbCycleParams; fills: IbFill[]; corrections: IbCorrection[]; holds: IbHold[]; closes: IbClose[]; priceSplits: IbPriceSplit[] }

const CLOSES_LEAD_DAYS = 20

export async function loadIbParts(run: IbRunRow, repos: IbLoadRepos): Promise<IbParts> {
  const [cycles, fills, corrections, holds, priceSplits] = await Promise.all([
    repos.ibCycleRepo.listForRun(run.id), repos.ibFillRepo.listForRun(run.id), repos.ibCorrectionRepo.listForRun(run.id), repos.ibHoldRepo.listForRun(run.id),
    repos.priceSplitRepo.listForTicker(run.ticker),
  ])
  const from = cycles[0] ? addDays(cycles[0].startDate, -CLOSES_LEAD_DAYS) : undefined
  const rows = await repos.priceHistoryRepo.listForTicker(run.ticker, from)
  return { run, cycles, fills, corrections, holds, closes: rows.map((r) => ({ date: r.tradeDate, close: r.close })), priceSplits }
}

export const paramsOf = (c: IbCycleRow): IbCycleParams =>
  ({ startDate: c.startDate, poolCents: c.poolCents, surplusCents: c.surplusCents, splits: c.splits, volatilityPpm: c.volatilityPpm })

const need = <T>(c: IbCorrectionRow, v: T | null): T => {
  if (v === null) throw new Error(`ib correction ${c.id} (${c.kind}) is missing a value`)
  return v
}

export function correctionOf(c: IbCorrectionRow): IbCorrection {
  switch (c.kind) {
    case 'split': return { id: c.id, kind: 'split', effectiveOn: c.effectiveOn, ratioNum: need(c, c.ratioNum), ratioDen: need(c, c.ratioDen) }
    case 'manual': return { id: c.id, kind: 'manual', effectiveOn: c.effectiveOn, shares: need(c, c.shares), avgPrice: need(c, c.avgPrice) }
    case 'cash': return { id: c.id, kind: 'cash', effectiveOn: c.effectiveOn, amountCents: need(c, c.amountCents) }
    case 'none': return { id: c.id, kind: 'none', effectiveOn: c.effectiveOn }
  }
}

const fillOf = (f: IbFillRow): IbFill => ({ id: f.id, side: f.side, shares: f.shares, price: f.price, feeCents: f.fee, filledOn: f.filledOn })

/**
 * What belongs to one cycle: the fills booked after it opened (up to the next one's mark) and the corrections dated within it.
 * The latest cycle also gets a computed split correction for every recorded split the run has not answered yet.
 * `corrections`: the run's correction rows to read, for a would-be write; the stored ones by default.
 */
export function sliceOf(parts: IbParts, cycle: IbCycleRow, corrections: readonly IbCorrectionRow[] = parts.corrections): IbSlice {
  const next = parts.cycles.find((c) => c.seq === cycle.seq + 1)
  const fills = parts.fills.filter((f) => f.id > cycle.openFillId && (next === undefined || f.id <= next.openFillId))
  const stored = corrections.filter((c) => c.effectiveOn >= cycle.startDate && (next === undefined || c.effectiveOn < next.startDate)).map(correctionOf)
  const assumed = next === undefined ? assumedCorrections(splitStates(parts, corrections)) : []
  return {
    cycle: paramsOf(cycle), fills: fills.map(fillOf), corrections: [...stored, ...assumed], holds: parts.holds, closes: parts.closes,
    priceSplits: priceSplitsOf(parts.priceSplits, corrections),
  }
}

export const lastFillId = (fills: readonly { id: number }[]): number => fills.reduce((m, f) => Math.max(m, f.id), 0)
