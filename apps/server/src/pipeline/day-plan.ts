import type { ISODate } from '@st/calendar'
import type { DayPlan, Run, RunState } from '@st/core'
import { ageState, computeOrders } from '@st/strategies'
import { renderDigest } from '@st/telegram/digest'
import { langOf } from '@st/telegram/i18n'
import type { NewOrder, RunRow } from '../domain/repo-types'
import type { DayDeps } from './day'
import { notifyDay } from './notify'

export interface PlannedDay { state: RunState; plan: DayPlan; unconfirmedIds: number[]; lastClose: bigint }

/**
 * The day's orders of a mean-reversion run from its stored state and the close (in the terms of the stored books), saved with the state in one
 * transaction. The buckets are aged to `today` first (`ageState`: the trading days since each buy date), so planning a day again, or after a
 * paused or failed morning, gives the same ages. The caller holds the run's lock; nothing inside takes it.
 */
export async function computeAndSave(deps: DayDeps, run: RunRow, today: ISODate, lastClose: bigint): Promise<PlannedDay> {
  const state0 = await deps.repos.bucketRepo.loadState(run.id)
  const mrParams = deps.params(run)
  const state = ageState(state0, today, mrParams.maxAgeDays)
  const plan: DayPlan = computeOrders(run as Run, state, { lastClose }, mrParams)

  const unconfirmed = await deps.repos.orderRepo.listUnreportedStale(run.id)
  const perDate = new Map<string, number>()
  for (const o of unconfirmed) perDate.set(o.tradeDate, (perDate.get(o.tradeDate) ?? 0) + 1)
  for (const [date, count] of [...perDate].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    plan.notices.push({ code: 'unconfirmed', params: { count, date } })
  }

  const rows = plan.orders.map((o): NewOrder => ({
    runId: run.id,
    tradeDate: today,
    kind: o.kind,
    bucketIdx: o.bucketIndex,
    limitPrice: o.limitPrice,
    shares: o.shares,
    status: 'open',
  }))
  // orders and state in one transaction: both are written or neither is
  await deps.repos.bucketRepo.saveStateWithOrders(run.id, state, rows)
  return { state, plan, unconfirmedIds: unconfirmed.map((o) => o.id), lastClose }
}

/** Sends the day's digest of a planned run (outside the lock) and marks the stale orders it named as reported once a copy of it exists. */
export async function sendDigest(deps: DayDeps, run: RunRow, today: ISODate, planned: PlannedDay, lastCloseDate: ISODate): Promise<void> {
  const ctx = { tradeDate: today, lastClose: planned.lastClose, lastCloseDate }
  const chunks = renderDigest(run as Run, planned.plan, ctx, langOf(deps.digestLang), planned.state.ages)
  const { recorded } = await notifyDay(deps, run.id, { record: chunks.join('\n\n'), send: chunks }, 'digest')
  // Mark only once a copy of the digest exists; otherwise the orders are named again next morning.
  if (recorded > 0 && planned.unconfirmedIds.length > 0) {
    try {
      await deps.repos.orderRepo.markReported(planned.unconfirmedIds)
    } catch (e) {
      console.error('mark reported failed:', { runId: run.id, ticker: run.ticker }, String(e))
    }
  }
}
