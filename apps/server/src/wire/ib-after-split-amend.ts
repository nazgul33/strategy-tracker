import { langOf } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { ibNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { splitAnswerOn } from '../domain/ib/splits'
import type { NewPriceSplit } from '../domain/repo-types'
import type { IbAfterSplitDeps } from './ib-after-split'
import { sendChangedOrders } from './ib-orders'
import { cycleAssumes } from '../domain/ib/split-cycles-rule'

/**
 * After an amendment: every active IB run on the ticker (normTicker) not in `skip`, with no answer on the split's day and whose latest
 * cycle began on or before it, gets its order day's changed orders with the replace line (`sendChangedOrders`, onlyReplace), one run
 * after the other. A paused run gets nothing. Never rejects; a run that fails is logged and the next one is tried.
 * It holds no run lock: the answers are read without one, and `sendChangedOrders` takes each run's own lock for its read and write and
 * sends after releasing it. It asks for no price. After the day's close (`sessionCloseOf`) the order day is the next one, for which nothing was sent, so
 * nothing goes out (the morning's 04:30 job plans it on the new ratio).
 */
export async function resendAfterAmendment(
  deps: IbAfterSplitDeps, split: Pick<NewPriceSplit, 'ticker' | 'effectiveOn'>, skip: ReadonlySet<number>,
): Promise<void> {
  const { repos } = deps
  let runs: IbRunRow[]
  try {
    runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(split.ticker) && !skip.has(r.id))
  } catch (e) {
    console.error('ib orders after a corrected split failed:', normTicker(split.ticker), String(e))
    return
  }
  const { now, clock } = ibNowOf(deps)
  const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
  for (const run of runs) {
    try {
      if (splitAnswerOn(await repos.ibCorrectionRepo.listForRun(run.id), split.effectiveOn) !== null) continue
      if (!cycleAssumes(await repos.ibCycleRepo.latest(run.id), split.effectiveOn)) continue
      await sendChangedOrders(run, langOf(deps.lang), { repos, now, clock, notify }, { onlyReplace: true })
    } catch (e) {
      console.error('ib orders after a corrected split failed:', { runId: run.id }, String(e))
    }
  }
}
