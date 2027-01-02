import type { ISODate } from '@st/core'
import type { NewPriceSplit } from '../domain/repo-types'
import { liveRuns, type SplitPauseRun } from '../domain/split-open'
import { pauseDepsOf } from '../domain/split-pause-types'
import { splitClosedToday } from '../domain/today-fills'
import type { RecordedContext } from '../market/splits'
import { openSplitEvents } from '../wire/split-events'
import type { DayDeps } from './day'
import { stopsList } from './mr-send-today'
import { sendToday } from './send-today'

type AfterRecord = (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>

/** The recorder's step after a split is recorded, quietly or not: `openSplitEvents` for the ticker. */
export function makeSplitPauseStart(deps: DayDeps): AfterRecord {
  return (split) => openSplitEvents(pauseDepsOf(deps), split.ticker)
}

/**
 * Whether an active MR or VR run still has no list of today in the recorded terms: MR with no row that stops one (`stopsList`), VR marked so.
 * `amended`: the record changed a ratio. His figures are on the old one, so the answer owes no list: one he cancelled stays cancelled.
 */
async function stillWaits(deps: DayDeps, run: SplitPauseRun, today: ISODate, amended: boolean): Promise<boolean> {
  if (run.strategy === 'vr') return (await deps.repos.splitEventRepo.listForRun(run.id)).some((e) => e.ordersWait)
  const answer = (await splitClosedToday(deps.repos, run.id, today))?.answer
  const figures = !amended && answer !== undefined && answer.kind !== 'none'
  return !(await deps.repos.orderRepo.listForRun(run.id, today)).some((o) => stopsList(o, figures))
}

/**
 * The last step after a record: today's orders (`send`) for the active MR and VR runs of the ticker that still wait for them. IB's are
 * `makeIbAfterSplit`'s. A run that fails is logged and the others go on; never throws.
 */
export function makeWaitingAfterSplit(deps: DayDeps, send: typeof sendToday = sendToday): AfterRecord {
  return async (split, ctx) => {
    let runs: SplitPauseRun[]
    try {
      runs = await liveRuns(deps.repos, split.ticker)
    } catch (e) {
      console.error('[splits] waiting orders: the runs could not be listed:', split.ticker, String(e))
      return
    }
    for (const run of runs.filter((r) => r.status === 'active' && r.strategy !== 'ib')) {
      try {
        // A list is owed: a VR ladder another job sends from here on is the one.
        if (await stillWaits(deps, run, deps.today(), ctx?.amendedFrom != null)) await send(deps, run.id, true)
      } catch (e) {
        console.error('[splits] waiting orders failed:', { runId: run.id }, String(e))
      }
    }
  }
}
