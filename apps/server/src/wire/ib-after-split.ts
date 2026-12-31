import type { ISODate } from '@st/core'
import { normTicker } from '../db/repos-bars'
import { closeFixedOf, dayStateOf } from '../domain/ib/day-plan'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { releaseExplainedHold } from '../domain/ib/split-hold'
import type { NewPriceSplit } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import { cancelForSplit } from './ib-day-cancel'
import { sendWaitingOrders, type IbWaitingSendDeps } from './ib-waiting-send'

export type IbAfterSplitDeps = IbWaitingSendDeps

/**
 * Under each run's lock, releases every paused IB run on the ticker held `split-suspected` whose open hold the split explains
 * (`explainsHold`): the hold ends on the order day and the run is active again; the split is then assumed as any recorded split.
 * Each run is read and released under its own lock, one after the other and never nested, so no lock of the after-split chain is held
 * here. Answers the released runs whose hold was raised today and whose day has no close part and no cancel mark: the ones whose orders the
 * caller sends.
 * Never throws; a run that goes wrong is logged and the others go on.
 */
export async function releaseExplainedHolds(deps: IbAfterSplitDeps, split: { ticker: string; effectiveOn: ISODate }, today: ISODate): Promise<IbRunRow[]> {
  const { repos } = deps
  const released: IbRunRow[] = []
  let runs: IbRunRow[]
  try {
    runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'paused' && r.holdReason === 'split-suspected' && normTicker(r.ticker) === normTicker(split.ticker))
  } catch (e) {
    console.error('ib split holds released by a recorded split failed:', normTicker(split.ticker), String(e))
    return released
  }
  const now = nyNowOf(deps)
  for (const { id } of runs) {
    try {
      const answered = await withRunLock(id, async () => {
        const run = await repos.ibRunRepo.get(id)
        if (!run || run.status !== 'paused' || run.holdReason !== 'split-suspected') return null
        const hold = await releaseExplainedHold(repos, id, split.effectiveOn, orderDay(now), 'a recorded split', { runId: id, ticker: normTicker(split.ticker), splitOn: split.effectiveOn })
        if (hold === null) return null
        const fixed = closeFixedOf(await dayStateOf(repos, id, today))
        return hold.fromDate === today && !fixed ? { ...run, status: 'active' as const, holdReason: null } : undefined
      })
      if (answered) released.push(answered)
    } catch (e) {
      console.error('ib split hold released by a recorded split failed:', { runId: id }, String(e))
    }
  }
  return released
}

/**
 * After a split is recorded: with the split's day (`effectiveOn`) it first releases the runs held for a split it explains
 * (`releaseExplainedHolds`); those whose hold was raised today and whose day has no close part and no cancel mark join the runs sent next. Then the runs whose
 * orders for today the books no longer give have their day cancelled (`cancelForSplit`), an amended ratio included. Then
 * `sendWaitingOrders` sends every active run on the ticker that a morning skipped today (any reason) and
 * that the record leaves unblocked, the plan showing the recorded split as assumed; a second record sends nothing. Never rejects.
 * It runs for every record (`onRecorded`), quiet records included, whether or not the notice is sent. A split recorded alone
 * (no stored price before it, nothing replaced or amended) runs it too, with no notice, so that a run a morning skipped
 * for its split is sent at once.
 */
export function makeIbAfterSplit(
  deps: IbAfterSplitDeps,
): (split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }) => Promise<void> {
  return async (split) => {
    try {
      const { effectiveOn } = split
      // First, so that a run released here is cancelled, or planned and sent, as the others are; a record with no day releases and cancels nothing.
      const released = effectiveOn === undefined ? [] : await releaseExplainedHolds(deps, { ticker: split.ticker, effectiveOn }, nyNowOf(deps).today)
      if (effectiveOn !== undefined) await cancelForSplit(deps, { ticker: split.ticker, effectiveOn }, 'a recorded split')
      await sendWaitingOrders(deps, split.ticker, released, 'a recorded split')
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
