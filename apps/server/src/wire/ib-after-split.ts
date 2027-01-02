import type { ISODate } from '@st/core'
import { normTicker } from '../db/repos-bars'
import { dropOldTermsPrice } from '../domain/reference-price'
import type { NewPriceSplit } from '../domain/repo-types'
import type { RecordedContext } from '../market/splits'
import { cancelForSplit } from './ib-day-cancel'
import { sendWaitingOrders, type IbWaitingSendDeps } from './ib-waiting-send'

export type IbAfterSplitDeps = IbWaitingSendDeps

/**
 * After a split is recorded: the runs whose orders for today the books no longer give have their day cancelled (`cancelForSplit`), an amended
 * ratio included. Then the split day's stored price is dropped when it is from before the split (`dropOldTermsPrice`), and whatever it is when
 * the record amended a ratio (`ctx.amendedFrom`): it was stored or kept under the other ratio. Only after the cancels: a day with no stored
 * price reads `no-price`, which would cancel the sent day of a run the record changes nothing for. Then `sendWaitingOrders` sends every active run on the ticker that a morning skipped today (any reason) and that the record
 * leaves unblocked, the plan showing the recorded split as assumed; a second record sends nothing. No paused run is resumed: only the owner
 * does that. Never rejects. It runs for every record (`onRecorded`), quiet records included, whether or not the notice is sent. A split
 * recorded alone (no stored price before it, nothing replaced or amended) runs it too, with no notice, so that a run a morning skipped for
 * its split is sent at once.
 */
export function makeIbAfterSplit(
  deps: IbAfterSplitDeps,
): (split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }, ctx?: Pick<RecordedContext, 'amendedFrom'>) => Promise<void> {
  return async (split, ctx) => {
    try {
      const { effectiveOn } = split
      // A record with no day cancels and drops nothing.
      if (effectiveOn !== undefined) {
        await cancelForSplit(deps, { ticker: split.ticker, effectiveOn }, 'a recorded split')
        if (ctx?.amendedFrom) await deps.repos.ibRefPriceRepo.remove(split.ticker, effectiveOn)
        else await dropOldTermsPrice(deps.repos, split.ticker, effectiveOn)
      }
      await sendWaitingOrders(deps, split.ticker, 'a recorded split')
    } catch (e) {
      console.error('ib orders after a recorded split failed:', normTicker(split.ticker), String(e))
    }
  }
}

/** Runs the steps one after the other; a step that rejects is logged and does not stop the ones after it. */
export function inOrder<A extends unknown[]>(label: string, steps: ((...args: A) => Promise<void>)[]): (...args: A) => Promise<void> {
  return async (...args) => {
    for (const step of steps) {
      try {
        await step(...args)
      } catch (e) {
        console.error(label, String(e))
      }
    }
  }
}
