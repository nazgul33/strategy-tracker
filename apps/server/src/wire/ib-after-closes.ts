import type { ISODate } from '@st/calendar'
import { normTicker } from '../db/repos-bars'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { DayDeps } from '../pipeline/day'
import { noticeAfterCandles } from './ib-after-candles'
import { withdrawTakeProfits } from './ib-take-profit-notice'

export interface DailyChangedHook {
  (ticker: string, dates: ISODate[]): void
  /** Resolves when every step queued so far has run. */
  idle(): Promise<void>
}

/**
 * The dates a step looks at: those from the earliest start of the latest cycle of the active or paused runs of `ticker` on. No run reads an
 * earlier day (a past day counts from its run's latest cycle's start), so a backfill of years of bars asks no per-date question. The dates
 * as they are when the cycles cannot be read; none when no such run has a cycle.
 */
async function datesFrom(deps: DayDeps, mine: readonly IbRunRow[], dates: ISODate[]): Promise<ISODate[]> {
  try {
    let from: ISODate | undefined
    for (const run of mine) {
      const start = (await deps.repos.ibCycleRepo.listForRun(run.id)).at(-1)?.startDate
      if (start !== undefined && (from === undefined || start < from)) from = start
    }
    return from === undefined ? [] : dates.filter((d) => d >= from)
  } catch (e) {
    console.error('[ib-after-closes] cycle list failed:', String(e))
    return dates
  }
}

/** The run list of a step, read once for the withdrawals and the notice; undefined when it could not be read (the notice step then reads it itself). */
async function withdrawFor(deps: DayDeps, ticker: string, dates: ISODate[]): Promise<{ runs: IbRunRow[]; dates: ISODate[] } | undefined> {
  const { ibRunRepo } = deps.repos
  if (!ibRunRepo) return undefined
  let runs: IbRunRow[]
  try {
    runs = await ibRunRepo.list()
  } catch (e) {
    console.error('[ib-after-closes] run list failed:', String(e))
    return undefined
  }
  const mine = runs.filter((r) => (r.status === 'active' || r.status === 'paused') && normTicker(r.ticker) === normTicker(ticker))
  const from = await datesFrom(deps, mine, dates)
  if (from.length > 0) {
    for (const run of mine) {
      try {
        await withdrawTakeProfits(deps, run, from)
      } catch (e) {
        console.error('[ib-after-closes] withdrawal failed:', { runId: run.id }, String(e))
      }
    }
  }
  return { runs, dates: from }
}

/**
 * The hook the daily price writers call (`onDailyChanged`): each call queues one step behind the earlier ones. A step first takes back the
 * told take-profits of the changed dates that the stored prices no longer show reached (`withdrawTakeProfits`, for every active or paused run
 * on the ticker), then serves the runs on the ticker whose orders sent for the order day the changed dates may move (`noticeAfterCandles` with
 * `daily`), both only on the dates from the earliest latest-cycle start of those runs (`datesFrom`). The writer never waits for a step and a step never throws: one that goes wrong is logged and the next runs.
 */
export function makeDailyChangedHook(deps: DayDeps): DailyChangedHook {
  let chain: Promise<void> = Promise.resolve()
  const hook = ((ticker: string, dates: ISODate[]): void => {
    chain = chain.then(async () => {
      try {
        const read = await withdrawFor(deps, ticker, dates)
        const from = read?.dates ?? dates
        if (from.length > 0) await noticeAfterCandles(deps, { [ticker]: from }, () => true, { daily: true, runs: read?.runs })
      } catch (e) {
        console.error('[ib-after-closes] step failed:', String(e))
      }
    })
  }) as DailyChangedHook
  hook.idle = () => chain
  return hook
}
