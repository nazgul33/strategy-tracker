import { withRunLock } from '../run-lock'
import { storeReference, type ReferencePriceDeps } from './reference-price'
import type { IbRunRow } from './repo-types'
import type { IbPlanDeps } from './runs'
import { MORNING_PASS_AT } from './order-day'
import { orderDayPlan } from './resend'

/** `split-held` is the route's: the stored price moved like a split and the run was paused (`holdSplitJumps`); `fetchIbReference` never answers it. */
export type IbReferenceOutcome = 'stored' | 'final' | 'blocked' | 'not-today' | 'too-early' | 'no-price' | 'split-held'

/**
 * "Try fetching the current price": under the run lock the plan is read again (a reading stores nothing); a blocked plan, one that is
 * final already (a stored reference is never replaced) or one for another day than today stores nothing, and so does a press before
 * 04:30 New York (`too-early`, checked after those, right before the fetch). Otherwise the price of today, else the close of the
 * day's newest finished candle, is stored as the day's reference: never the last close, which is what a provisional plan already stands on.
 * The caller has asked the provider for splits first, as a pass of the 04:30 job does.
 */
export async function fetchIbReference(
  run: IbRunRow, deps: IbPlanDeps & { fetchPriceOfToday?: ReferencePriceDeps['fetchPriceOfToday'] },
): Promise<IbReferenceOutcome> {
  return (await fetchIbReferenceResult(run, deps)).outcome
}

/** `fetchIbReference` with whether this call's own insert stored the row (`storedNow`: another writer's row is not), for the caller that then replaces the other runs' provisional orders. */
export function fetchIbReferenceResult(
  run: IbRunRow, deps: IbPlanDeps & { fetchPriceOfToday?: ReferencePriceDeps['fetchPriceOfToday'] },
): Promise<{ outcome: IbReferenceOutcome; storedNow: boolean }> {
  const answer = (outcome: IbReferenceOutcome, storedNow = false) => ({ outcome, storedNow })
  return withRunLock(run.id, async () => {
    const { plan } = await orderDayPlan(run, deps)
    if (plan.blocked !== null) return answer('blocked')
    if (!plan.provisional) return answer('final')
    if (plan.date !== deps.now.today) return answer('not-today')
    // The method's reference price is the one at 04:30 New York: an earlier press would store a thinner, earlier price for the whole day.
    if (deps.now.time < MORNING_PASS_AT) return answer('too-early')
    const stored = await storeReference({ repos: deps.repos, fetchPriceOfToday: deps.fetchPriceOfToday, at: deps.now.at }, run.ticker, plan.date)
    return stored === null ? answer('no-price') : answer('stored', stored.storedNow)
  })
}
