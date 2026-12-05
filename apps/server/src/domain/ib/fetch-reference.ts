import { withRunLock } from '../run-lock'
import { referencePrice, type ReferencePriceDeps } from './reference-price'
import type { IbRunRow } from './repo-types'
import type { IbReadDeps } from './runs'
import { MORNING_PASS_AT } from './order-day'
import { orderDayPlan } from './resend'

export type IbReferenceOutcome = 'stored' | 'final' | 'blocked' | 'not-today' | 'too-early' | 'no-price'

/**
 * "Try fetching the current price": under the run lock the plan is read again; a blocked plan, one that is final already (a stored reference
 * is never replaced) or one for another day than today stores nothing, and so does a press before 04:30 New York (`too-early`, checked after
 * those, right before the fetch); a plan that turns final in the read itself (from 07:30, the plan's own
 * reading stores the candle's close) counts as stored. Otherwise the pre-market price, else the close of the day's stored
 * 04:00 candle, is stored as the day's reference: never the last close, which is what a provisional plan already stands on.
 * The caller has asked the provider for splits first, as a pass of the 04:30 job does.
 */
export function fetchIbReference(
  run: IbRunRow, deps: IbReadDeps & { fetchPreMarketPrice?: ReferencePriceDeps['fetchPreMarketPrice'] },
): Promise<IbReferenceOutcome> {
  return withRunLock(run.id, async () => {
    const before = await deps.repos.ibRefPriceRepo.get(run.ticker, deps.now.today)
    const { plan } = await orderDayPlan(run, deps)
    if (plan.blocked !== null) return 'blocked' as const
    // From 07:30 the plan's own reading stores the 04:00 candle's close: that is a reference stored by this press.
    if (!plan.provisional) return before === null && plan.date === deps.now.today ? ('stored' as const) : ('final' as const)
    if (plan.date !== deps.now.today) return 'not-today' as const
    // The method's reference price is the one at 04:30 New York: an earlier press would store a thinner, earlier price for the whole day.
    if (deps.now.time < MORNING_PASS_AT) return 'too-early' as const
    const stored = await referencePrice({ repos: deps.repos, fetchPreMarketPrice: deps.fetchPreMarketPrice }, run.ticker, plan.date, null)
    return stored === null ? ('no-price' as const) : ('stored' as const)
  })
}
