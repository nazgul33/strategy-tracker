import type { ISODate } from '@st/calendar'
import type { PriceSplitRow } from '../src/domain/repo-types'
import type { IbCorrectionRow, IbRunRow } from '../src/domain/ib/repo-types'
import { loadSplitBoard } from '../src/domain/split-decisions'
import { makePriceBarFakes } from './price-bar-fakes'
import { makeSplitCalendarFake, type SeedRow } from './split-calendar-fakes'

// The board over the fakes. Today is Thursday 2026-12-10; the entries and the splits a test seeds use that week and the one before.
export const TODAY = '2026-12-10' as ISODate
export const NOON = Date.parse('2026-12-10T17:00:00Z')

export function setup(o: { today?: ISODate } = {}) {
  const today = o.today ?? TODAY
  const clock = { ms: NOON }
  const cal = makeSplitCalendarFake(() => clock.ms)
  const bars = makePriceBarFakes(() => clock.ms)
  const oldestDaily = new Map<string, ISODate>()
  /** The IB runs and their corrections the board reads; empty until a test pushes into them. */
  const ibRuns: IbRunRow[] = []
  const ibCorrections: IbCorrectionRow[] = []
  const repos = {
    splitCalendarRepo: cal.splitCalendarRepo,
    priceSplitRepo: bars.priceSplitRepo,
    priceBarRepo: bars.priceBarRepo,
    priceHistoryRepo: { oldestDate: async (t: string) => oldestDaily.get(t) ?? null },
    ibRunRepo: { list: async () => ibRuns },
    ibCorrectionRepo: { listForRun: async (runId: number) => ibCorrections.filter((c) => c.runId === runId) },
  }
  const entry = (seed: Partial<SeedRow> = {}) => cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-07' as ISODate, ...seed }])[0]!
  const provider = (effectiveOn: string, over: Partial<PriceSplitRow> = {}) =>
    bars.priceSplits.push({ ticker: 'TQQQ', effectiveOn: effectiveOn as ISODate, numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x', ...over })
  /** A ticker the candle job has collected since `createdOn` (the New York day its row was made). */
  const collected = async (ticker: string, createdOn: string) => {
    await bars.priceBarRepo.tickers.ensure(ticker, 'run')
    bars.tickerRows.get(ticker)!.createdAt = Date.parse(`${createdOn}T17:00:00Z`)
  }
  /** A held ticker; its hold kept 2026-12-03 at half the price unless a test says otherwise. */
  const hold = async (ticker: string, ev: { factorPpm?: number | null; through?: ISODate | null; compared?: number; differed?: number } = {}) => {
    await bars.priceBarRepo.tickers.hold(ticker, { compared: ev.compared ?? 30, differed: ev.differed ?? 30, factorPpm: ev.factorPpm === undefined ? 500_000 : ev.factorPpm, through: ev.through === undefined ? '2026-12-03' as ISODate : ev.through })
  }
  const load = (tracked: string[] = ['TQQQ']) => loadSplitBoard({ repos, today, tracked })
  return { today, clock, cal, bars, repos, entry, provider, collected, hold, load, oldestDaily, ibRuns, ibCorrections }
}
