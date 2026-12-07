import type { ISODate } from '@st/calendar'
import type { DayDeps } from '../pipeline/day'
import { resendAfterCandles } from './ib-after-candles'

export interface DailyChangedHook {
  (ticker: string, dates: ISODate[]): void
  /** Resolves when every step queued so far has run. */
  idle(): Promise<void>
}

/**
 * The hook the daily price writers call (`onDailyChanged`): each call queues one step behind the earlier ones, which serves the runs on the
 * ticker whose orders sent for the order day the changed dates may move (`resendAfterCandles` with `daily`). The writer never waits for a
 * step and a step never throws: one that goes wrong is logged and the next runs.
 */
export function makeDailyChangedHook(deps: DayDeps): DailyChangedHook {
  let chain: Promise<void> = Promise.resolve()
  const hook = ((ticker: string, dates: ISODate[]): void => {
    chain = chain.then(async () => {
      try {
        await resendAfterCandles(deps, { [ticker]: dates }, () => true, { daily: true })
      } catch (e) {
        console.error('[ib-after-closes] step failed:', String(e))
      }
    })
  }) as DailyChangedHook
  hook.idle = () => chain
  return hook
}
