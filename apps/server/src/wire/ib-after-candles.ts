import type { ISODate } from '@st/calendar'
import { normTicker } from '../db/repos-bars'
import { isSettled } from '../domain/ib/assumed'
import { loadIbParts } from '../domain/ib/load'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import type { DayDeps } from '../pipeline/day'
import { noticeBooksChanged } from './ib-after-write'
import { afterWriteDepsOf } from './ib-books-notices'

/**
 * True when one of the run's days with a stored plan (a cancelled day has none) is among the changed `dates`, is from the latest cycle's start, is before the order day and is not
 * settled (`isSettled`): the not-counted-yet day and a day with no close included. The parts are read without the lock.
 */
export async function touchesUnsettled(run: IbRunRow, deps: DayDeps, read: IbPlanDeps, dates: ReadonlySet<string>): Promise<boolean> {
  const parts = await loadIbParts(run, deps.repos, orderDay(read.now))
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return false
  return parts.plans.some((s) => dates.has(s.tradeDate) && s.tradeDate >= cycle.startDate && s.tradeDate < parts.assumeBefore && !isSettled(parts, s.tradeDate))
}

/**
 * After a candle run that stored candles of past days (`gained`: ticker to the dates, as the collector reported them): every active Infinite
 * Buying run on such a ticker is told the plain notice when the order day's stored orders no longer match the books (`noticeBooksChanged`:
 * once per run and day, nothing for a day with no fixed part; no orders are sent). Returns the number of runs told.
 * The run list is read without the lock. `stillCurrent` is asked before each run and right before its claim: a job run that hung in the step
 * and was taken over serves no more runs.
 * `daily`: the dates are those of daily rows whose close or high changed (`makeDailyChangedHook`): a run is served only when
 * `touchesUnsettled`. `runs`: the run list the caller read already (the hook's step reads it once for its withdrawals and this step).
 * Never throws; a run that goes wrong is logged and the others go on.
 */
export async function noticeAfterCandles(
  deps: DayDeps, gained: Record<string, ISODate[]>, stillCurrent: () => boolean = () => true, opts: { daily?: boolean; runs?: readonly IbRunRow[] } = {},
): Promise<number> {
  const daily = opts.daily === true
  let done = 0
  try {
    const dates = new Map<string, Set<string>>()
    for (const [ticker, days] of Object.entries(gained)) {
      if (days.length > 0) dates.set(normTicker(ticker), new Set([...(dates.get(normTicker(ticker)) ?? []), ...days]))
    }
    if (dates.size === 0) return 0
    const { ibRunRepo } = deps.repos
    if (!ibRunRepo) return 0
    const read: IbPlanDeps = { repos: deps.repos, ...ibNowOf(deps) }
    for (const run of (opts.runs ?? (await ibRunRepo.list())).filter((r) => r.status === 'active' && dates.has(normTicker(r.ticker)))) {
      if (!stillCurrent()) {
        console.log('[ib-after-candles] the job run was taken over, no more runs are served')
        break
      }
      try {
        if (daily && !(await touchesUnsettled(run, deps, read, dates.get(normTicker(run.ticker))!))) continue
        if (await noticeBooksChanged(run, afterWriteDepsOf(deps), { stillCurrent })) done++
      } catch (e) {
        console.error('[ib-after-candles] run failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-after-candles] step failed:', String(e))
  }
  return done
}
