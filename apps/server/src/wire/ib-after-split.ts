import type { ISODate } from '@st/core'
import { normTicker } from '../db/repos-bars'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { releaseExplainedHold } from '../domain/ib/split-hold'
import type { NewPriceSplit } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import type { RecordedContext } from '../market/splits'
import { resendAfterAmendment } from './ib-after-split-amend'
import { sendWaitingOrders, type IbWaitingSendDeps } from './ib-waiting-send'

export type IbAfterSplitDeps = IbWaitingSendDeps

/**
 * Under each run's lock, releases every paused IB run on the ticker held `split-suspected` whose open hold the split explains
 * (`explainsHold`): the hold ends on the order day and the run is active again; the split is then assumed as any recorded split.
 * Each run is read and released under its own lock, one after the other and never nested, so no lock of the after-split chain is held
 * here. Answers the released runs whose hold was raised today and that have no sent row today, or whose hold was a `premarket` one (its
 * message told the owner to cancel the orders sent): the ones whose orders the caller sends. `toldToCancel` is true for a released `premarket`
 * hold with a sent row today: its orders go out again even when they equal the sent ones.
 * Never throws; a run that goes wrong is logged and the others go on.
 */
export async function releaseExplainedHolds(deps: IbAfterSplitDeps, split: { ticker: string; effectiveOn: ISODate }, today: ISODate): Promise<(IbRunRow & { toldToCancel: boolean })[]> {
  const { repos } = deps
  const released: (IbRunRow & { toldToCancel: boolean })[] = []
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
        const sent = await repos.ibDayLogRepo.latestForDate(id, today, SENT_KINDS)
        // A premarket hold's message told the owner to cancel the orders already sent, so its run is sent the day's orders again.
        return hold.fromDate === today && (sent === null || hold.splitTrigger === 'premarket')
          ? { ...run, status: 'active' as const, holdReason: null, toldToCancel: sent !== null && hold.splitTrigger === 'premarket' }
          : undefined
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
 * (`releaseExplainedHolds`); those whose hold was raised today and that have no sent row today (or that were held by a pre-market jump)
 * join the runs sent next; one held by a pre-market jump with a sent row today is sent its orders even when they equal the sent ones (`toldToCancel`, `evenIfSame`). Then `sendWaitingOrders` sends every active run on the ticker that a morning skipped today (any reason) and
 * that the record leaves unblocked, the plan showing the recorded split as assumed; a second record sends nothing. Never rejects.
 * It runs for every record (`onRecorded`), quiet records included, whether or not the notice is sent. A split recorded alone
 * (`ctx.alone`: no stored price before it, nothing replaced or amended) runs it too, with no notice, so that a run a morning skipped
 * for its split is sent at once.
 * For an amendment (`ctx.amendedFrom`) it ends with `resendAfterAmendment`, whatever came of the sends above: the runs it did not send
 * above that assumed the old ratio get their changed orders again.
 */
export function makeIbAfterSplit(
  deps: IbAfterSplitDeps,
): (split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }, ctx?: Pick<RecordedContext, 'amendedFrom'>) => Promise<void> {
  /** Releases the runs the record explains, then sends every run it unblocks; answers the ids sent. */
  async function sendWaiting(split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }): Promise<Set<number>> {
    // First, so that a run released here is planned and sent below as the runs that waited for an expected split are; a record with no day releases nothing.
    const released = split.effectiveOn === undefined ? [] : await releaseExplainedHolds(deps, { ticker: split.ticker, effectiveOn: split.effectiveOn }, nyNowOf(deps).today)
    return sendWaitingOrders(deps, split.ticker, released.map(({ toldToCancel: _told, ...run }) => run), 'a recorded split', new Set(released.filter((r) => r.toldToCancel).map((r) => r.id)))
  }

  return async (split, ctx) => {
    let sent = new Set<number>()
    try {
      sent = await sendWaiting(split)
    } catch (e) {
      console.error('ib orders after a recorded split failed:', normTicker(split.ticker), String(e))
    }
    // After the step's own sends, whatever came of them: a corrected ratio changes the orders of the runs that assumed the old one.
    if (ctx?.amendedFrom && split.effectiveOn !== undefined) await resendAfterAmendment(deps, { ticker: split.ticker, effectiveOn: split.effectiveOn }, sent)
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
