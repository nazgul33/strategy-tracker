import type { OHLCBar, SplitEvent } from '@st/market-data'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { inOrder, makeIbAfterSplit, makeIbPriceDrop } from '../src/wire/ib-after-split'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, priceOfToday, seedCloses } from './ib-day-fixture'

export const FRI = '2026-12-04'
export const SPLIT: SplitEvent = { date: IB_TODAY, numerator: 2, denominator: 1 }
export const bar = (date: string, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })
export const AT_09_40 = () => new Date(`${IB_TODAY}T14:40:00Z`) // winter: New York is UTC-5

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

/**
 * A run skipped at 07:00 for the split the calendar lists (`jobPremarket`: what the job's passes fetch, a price by default so that the day's
 * reference is stored), then the provider's report of it at 09:40 through the real recorder, whose `onRecorded` is the step under test.
 * `afterPremarket`: what that step's pre-market fetch answers (none wired when it is left out; its calls are in `preCalls`).
 * `at`: the moment of the record (09:40 by default).
 * `secondRun`: a second flat run on the ticker, skipped the same way. `bars`: what the recorder's refresh of the stored prices answers.
 */
export async function skippedForSplit(o: { jobPremarket?: SetupOpts['premarket']; afterPremarket?: bigint | null | 'throw'; secondRun?: boolean; bars?: OHLCBar[]; at?: Date } = {}) {
  const s = await waiting({ premarket: o.jobPremarket === undefined ? 505_000n : o.jobPremarket })
  const second = o.secondRun ? await addIbRun(s.f, 'TQQQ', 'T2') : null
  const passed = await runIbMorning(s.deps, { kind: 'retry' })
  if (typeof passed === 'string' || passed.skipped !== (o.secondRun ? 2 : 1)) throw new Error(`the 07:00 pass did not skip the run(s): ${JSON.stringify(passed)}`)
  const preCalls: [string, string][] = []
  const after = makeIbAfterSplit({
    repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: () => o.at ?? AT_09_40(),
    ...(o.afterPremarket === undefined ? {} : {
      fetchPriceOfToday: async (ticker: string, date: string) => {
        preCalls.push([ticker, date])
        if (o.afterPremarket === 'throw') throw new Error('pre-market down')
        return o.afterPremarket === null ? null : priceOfToday(o.afterPremarket!, date)
      },
    }),
  })
  const bars = o.bars ?? [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)]
  const record = makeSplitRecorder({
    cycleStarts: async () => [],
    fetchBars: async () => ({ bars, splits: [] }), repos: s.f.repos, today: () => IB_TODAY,
    onRecorded: inOrder('after a record:', [makeIbPriceDrop({ repos: s.f.repos }), after]),
  })
  return { s, second, after, preCalls, record: () => record('TQQQ', [SPLIT]) }
}
