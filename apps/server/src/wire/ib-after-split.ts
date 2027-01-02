import type { ISODate } from '@st/core'
import { normTicker } from '../db/repos-bars'
import { dropOldTermsPrice, type PriceTermsRepos } from '../domain/reference-price'
import type { NewPriceSplit } from '../domain/repo-types'
import type { RecordedContext } from '../market/splits'
import { cancelForSplit } from './ib-day-cancel'
import { sendWaitingOrders, type IbWaitingSendDeps } from './ib-waiting-send'

export type IbAfterSplitDeps = IbWaitingSendDeps

/**
 * The record's step before the split pause: drops the split day's stored price where it is not to be kept (`dropOldTermsPrice`; after an amended
 * ratio, whatever it is), so that no message of the record is out, and no Resume pressed on one, while a stale price is stored. A later cancel
 * does not take the drop for a change (`cancelForSplit` judges such a day on the price its orders were made on). Never rejects.
 */
export function makeIbPriceDrop(
  deps: { repos: PriceTermsRepos },
): (split: Pick<NewPriceSplit, 'ticker' | 'effectiveOn'>, ctx: Pick<RecordedContext, 'amendedFrom'>) => Promise<void> {
  return (split, ctx) => dropOldTermsPrice(deps.repos, split.ticker, split.effectiveOn, !!ctx.amendedFrom)
}

/**
 * After a split is recorded: the runs whose orders for today the books no longer give have their day cancelled (`cancelForSplit`), an amended
 * ratio included. Then `sendWaitingOrders` sends every active run on the ticker that a morning skipped today (any reason) and that the record
 * leaves unblocked, the plan showing the recorded split as assumed; a second record sends nothing. No paused run is resumed: only the owner
 * does that. Never rejects. It runs for every record (`onRecorded`), quiet records included, whether or not the notice is sent. A split
 * recorded alone (no stored price before it, nothing replaced or amended) runs it too, with no notice, so that a run a morning skipped for
 * its split is sent at once.
 */
export function makeIbAfterSplit(deps: IbAfterSplitDeps): (split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }) => Promise<void> {
  return async (split) => {
    try {
      const { effectiveOn } = split
      // A record with no day cancels nothing.
      if (effectiveOn !== undefined) await cancelForSplit(deps, { ticker: split.ticker, effectiveOn }, 'a recorded split')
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
