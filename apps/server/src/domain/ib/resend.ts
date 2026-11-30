import { renderIbOrders } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { withRunLock } from '../run-lock'
import { assumption } from './assumed'
import { assumedForPlan, type IbAssumedDayView } from './assumed-views'
import { logRow, ordersViewOf } from './day-log'
import type { IbRunRow } from './repo-types'
import { readLocked, type IbReadDeps } from './runs'
import { assumedSplitViews, type IbAssumedSplitView } from './split-views'
import { planView } from './view'

/**
 * Logs the order day's plan as the run page shows it. `blocked` writes nothing; `chunks` is the Telegram text, to be sent after the lock is
 * released, `assumedSplits` the splits that text asks the owner to answer and `assumedDays` the days it asks the owner to settle.
 */
export function logIbPlan(
  run: IbRunRow, lang: Lang, deps: IbReadDeps,
): Promise<'blocked' | { logId: number; chunks: string[]; assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[] }> {
  return withRunLock(run.id, async () => {
    const { parts, cycle, morning, waiting, target } = await readLocked(run, deps)
    const storedRef = await deps.repos.ibRefPriceRepo.get(parts.run.ticker, target)
    const plan = planView({
      run: parts.run, cycle, morning, storedRef, date: target, waiting, assumedSplits: assumedSplitViews(parts, cycle),
      ...assumedForPlan(assumption(parts, cycle), target),
    })
    if (plan.blocked !== null) return 'blocked' as const
    const chunks = renderIbOrders(ordersViewOf(parts.run, cycle, plan), lang)
    const logId = await deps.repos.ibDayLogRepo.insert(logRow(plan.provisional ? 'provisional' : 'resend', parts.run.id, cycle.seq, plan))
    return { logId, chunks, assumedSplits: plan.assumedSplits, assumedDays: plan.assumedDays }
  })
}
