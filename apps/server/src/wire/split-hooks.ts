import type { NewPriceSplit } from '../domain/repo-types'
import { pauseDepsOf } from '../domain/split-pause-types'
import type { RecordedContext } from '../market/splits'
import type { DayDeps } from '../pipeline/day'
import { sendToday } from '../pipeline/send-today'
import { makeSplitPauseStart, makeWaitingAfterSplit } from '../pipeline/split-recorded'
import { inOrder, makeIbAfterSplit, makeIbPriceDrop } from './ib-after-split'
import { makeIbSplitMerge } from './ib-split-merge'
import type { SplitHooks } from './run-resume'
import { lookForJumps } from './split-jump'
import { makeSplitNotice } from './split-notice'

type AfterRecord = (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>

/** What a Resume, an answer and an IB entry use: the look at the ticker's price and the sender of the run's orders of today. */
export function splitHooksOf(deps: DayDeps): SplitHooks {
  return { look: (ticker) => lookForJumps(deps, [ticker]), sendToday: (runId, owed) => sendToday(deps, runId, owed) }
}

/**
 * The split recorder's `onRecorded`, in this order: an owner's split next to the record is merged first (or the owner is asked), so that the
 * notice does not point at a row that is gone; the split day's stored price is dropped where it is not to be kept (`makeIbPriceDrop`), before
 * any message that a Resume can be pressed on; the runs on the ticker are paused (`openSplitEvents`, a quietly recorded split too); the owner is
 * told of the record; IB days the record changes are cancelled and IB runs that wait get their orders (`makeIbAfterSplit`); then the active MR
 * and VR runs that waited for the record get theirs.
 * `deps` is read at each record: the recorder is built before the day's dependencies.
 */
export function afterRecord(deps: () => DayDeps): AfterRecord {
  const late = (make: (d: DayDeps) => AfterRecord): AfterRecord => (split, ctx) => make(deps())(split, ctx)
  return inOrder('[splits] what follows a recorded split failed:', [
    late((d) => makeIbSplitMerge(pauseDepsOf(d))),
    late((d) => makeIbPriceDrop(pauseDepsOf(d))),
    late(makeSplitPauseStart),
    late((d) => makeSplitNotice(pauseDepsOf(d))),
    late((d) => makeIbAfterSplit(pauseDepsOf(d))),
    late(makeWaitingAfterSplit),
  ])
}
