import type { ISODate } from '@st/calendar'
import { normTicker } from '../db/repos-bars'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { DayDeps } from '../pipeline/day'
import { resendAfterCandles } from './ib-after-candles'
import { withdrawTakeProfits } from './ib-take-profit-notice'

export interface DailyChangedHook {
  (ticker: string, dates: ISODate[]): void
  /** Resolves when every step queued so far has run. */
  idle(): Promise<void>
}

/** The run list of a step, read once for the withdrawals and the resend; undefined when it could not be read (the resend then reads it itself). */
async function withdrawFor(deps: DayDeps, ticker: string, dates: ISODate[]): Promise<IbRunRow[] | undefined> {
  const { ibRunRepo } = deps.repos
  if (!ibRunRepo) return undefined
  let runs: IbRunRow[]
  try {
    runs = await ibRunRepo.list()
  } catch (e) {
    console.error('[ib-after-closes] withdrawal failed:', String(e))
    return undefined
  }
  for (const run of runs.filter((r) => (r.status === 'active' || r.status === 'paused') && normTicker(r.ticker) === normTicker(ticker))) {
    try {
      await withdrawTakeProfits(deps, run, dates)
    } catch (e) {
      console.error('[ib-after-closes] withdrawal failed:', { runId: run.id }, String(e))
    }
  }
  return runs
}

/**
 * The hook the daily price writers call (`onDailyChanged`): each call queues one step behind the earlier ones. A step first takes back the
 * told take-profits of the changed dates that the stored prices no longer show reached (`withdrawTakeProfits`, for every active or paused run
 * on the ticker), then serves the runs on the ticker whose orders sent for the order day the changed dates may move (`resendAfterCandles` with
 * `daily`). The writer never waits for a step and a step never throws: one that goes wrong is logged and the next runs.
 */
export function makeDailyChangedHook(deps: DayDeps): DailyChangedHook {
  let chain: Promise<void> = Promise.resolve()
  const hook = ((ticker: string, dates: ISODate[]): void => {
    chain = chain.then(async () => {
      try {
        const runs = await withdrawFor(deps, ticker, dates)
        await resendAfterCandles(deps, { [ticker]: dates }, () => true, { daily: true, runs })
      } catch (e) {
        console.error('[ib-after-closes] step failed:', String(e))
      }
    })
  }) as DailyChangedHook
  hook.idle = () => chain
  return hook
}
