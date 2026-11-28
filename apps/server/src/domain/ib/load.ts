import { addDays } from '@st/calendar'
import type { IbClose, IbCorrection, IbCycleParams, IbFill, IbHold } from '@st/strategies/infinite-buying'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbHoldRow, IbRepos, IbRunRow } from './repo-types'

export interface IbParts { run: IbRunRow; cycles: IbCycleRow[]; fills: IbFillRow[]; corrections: IbCorrectionRow[]; holds: IbHoldRow[]; closes: IbClose[] }
export interface IbLoadRepos extends Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibFillRepo' | 'ibCorrectionRepo' | 'ibHoldRepo' | 'ibRefPriceRepo' | 'ibDayLogRepo'> {
  priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint }[]> }
}
export interface IbSlice { cycle: IbCycleParams; fills: IbFill[]; corrections: IbCorrection[]; holds: IbHold[]; closes: IbClose[] }

const CLOSES_LEAD_DAYS = 20

export async function loadIbParts(run: IbRunRow, repos: IbLoadRepos): Promise<IbParts> {
  const [cycles, fills, corrections, holds] = await Promise.all([
    repos.ibCycleRepo.listForRun(run.id), repos.ibFillRepo.listForRun(run.id), repos.ibCorrectionRepo.listForRun(run.id), repos.ibHoldRepo.listForRun(run.id),
  ])
  const from = cycles[0] ? addDays(cycles[0].startDate, -CLOSES_LEAD_DAYS) : undefined
  const rows = await repos.priceHistoryRepo.listForTicker(run.ticker, from)
  return { run, cycles, fills, corrections, holds, closes: rows.map((r) => ({ date: r.tradeDate, close: r.close })) }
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

/** What belongs to one cycle: the fills booked after it opened (up to the next one's mark) and the corrections dated within it. */
export function sliceOf(parts: IbParts, cycle: IbCycleRow): IbSlice {
  const next = parts.cycles.find((c) => c.seq === cycle.seq + 1)
  const fills = parts.fills.filter((f) => f.id > cycle.openFillId && (next === undefined || f.id <= next.openFillId))
  const corrections = parts.corrections.filter((c) => c.effectiveOn >= cycle.startDate && (next === undefined || c.effectiveOn < next.startDate))
  return { cycle: paramsOf(cycle), fills: fills.map(fillOf), corrections: corrections.map(correctionOf), holds: parts.holds, closes: parts.closes }
}

export const lastFillId = (fills: readonly { id: number }[]): number => fills.reduce((m, f) => Math.max(m, f.id), 0)
