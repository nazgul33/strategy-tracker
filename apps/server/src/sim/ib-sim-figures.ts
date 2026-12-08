import { roundDiv } from '@st/core/money'
import { ibBooks } from '@st/strategies/infinite-buying'
import { bookedSliceOf } from '../domain/ib/load'
import type { IbCycleRow } from '../domain/ib/repo-types'
import type { IbSimCycleRecord, IbSimDayLight, IbSimFigures, IbSimResult } from './ib-sim-types'

const thousandths = (t: string): number => Number(t.replace('.', ''))

const sharesValue = (close: bigint | null, shares: number): number =>
  close === null ? 0 : Number(roundDiv(close * BigInt(shares), 100n))

function cycleRecord(r: IbSimResult, cycle: IbCycleRow, lastClose: bigint | null): IbSimCycleRecord {
  const days = r.days.filter((d) => d.cycleSeq === cycle.seq)
  const slice = bookedSliceOf({ ...r, run: { status: 'active', closedOn: null }, corrections: [], holds: [], closes: [], priceSplits: [] }, cycle)
  const books = ibBooks(slice.cycle, slice.fills, [])
  const ended = cycle !== r.cycles.at(-1) || r.stop !== null || (books.shares === 0 && books.sells > 0)
  const highest = days.reduce<string | null>((h, d) => (h === null || thousandths(d.t) > thousandths(h) ? d.t : h), null)
  return {
    seq: cycle.seq, startDate: cycle.startDate, endDate: ended ? (days.at(-1)?.date ?? cycle.startDate) : null, days: days.length,
    poolCents: cycle.poolCents, surplusCents: cycle.surplusCents, splits: cycle.splits, volatilityPpm: cycle.volatilityPpm, costPpm: cycle.costPpm,
    highestT: highest ?? '0', reverseDays: days.filter((d) => d.kind === 'reverse').length, feesCents: books.feesCents,
    resultCents: ended ? books.realizedCents : books.cashCents + sharesValue(lastClose, books.shares) - cycle.poolCents, ended,
  }
}

export function simFigures(r: IbSimResult, startPoolCents: number): { figures: IbSimFigures; cycles: IbSimCycleRecord[] } {
  const lastClose = r.days.findLast((d) => d.close !== null)?.close ?? null
  const cycles = r.cycles.map((c) => cycleRecord(r, c, lastClose))
  const surplusOf = (d: IbSimDayLight): number => r.cycles.find((c) => c.seq === d.cycleSeq)!.surplusCents

  let deepest: { value: number; on: IbSimDayLight['date'] } | null = null
  for (const d of r.days) {
    if (d.close === null) continue
    const value = d.cashCents + surplusOf(d) + sharesValue(d.close, d.shares)
    if (deepest === null || value < deepest.value) deepest = { value, on: d.date }
  }
  const last = r.days.at(-1)
  const endValueCents = last === undefined ? startPoolCents : last.cashCents + surplusOf(last) + sharesValue(lastClose, last.shares)
  const loss = deepest !== null && deepest.value < startPoolCents ? deepest : null

  return {
    cycles,
    figures: {
      endValueCents, resultCents: endValueCents - startPoolCents, cycles: cycles.length, cyclesEnded: cycles.filter((c) => c.ended).length, days: r.days.length,
      deepestLossCents: loss === null ? null : loss.value - startPoolCents, deepestLossOn: loss === null ? null : loss.on,
      reverseDays: cycles.reduce((n, c) => n + c.reverseDays, 0), feesCents: cycles.reduce((n, c) => n + c.feesCents, 0),
      first30mDay: r.days.find((d) => d.candles === '30m')?.date ?? null,
    },
  }
}
