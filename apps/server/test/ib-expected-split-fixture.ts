import type { OHLCBar, SplitEvent } from '@st/market-data'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses } from './ib-day-fixture'

export const FRI = '2026-12-04'
export const SPLIT: SplitEvent = { date: IB_TODAY, numerator: 2, denominator: 1 }
export const bar = (date: string, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })

export type Setup = Awaited<ReturnType<typeof ibDaySetup>>
export type SetupOpts = NonNullable<Parameters<typeof ibDaySetup>[1]>

/** A run on TQQQ since Friday holding 10 shares at 100.0000, the closes stored on the old basis, and the calendar listing a 2-for-1 split for today. */
export async function waiting(opts: SetupOpts = {}, over: Parameters<typeof ibDaySetup>[0] = {}): Promise<Setup> {
  const s = await ibDaySetup(over, opts)
  s.f.ib.cycles[0]!.startDate = FRI
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, FRI)
  await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
  s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
  return s
}
