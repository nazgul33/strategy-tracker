import { isDuplicateKey } from '../../db/duplicate-key'
import { withRunLock } from '../run-lock'
import type { PendingRepo } from '../repo-types'
import type { IbPendingRepo } from '../ib/repo-types-pending'
import type { VrPendingRepo } from '../vr/repo-types'
import { feeKnown, groupFills, ibRowsOf, mrRowsOf, vrRowsOf } from './pending-rows'
import type { BrokerFillRepo, BrokerFillRow, BrokerOrderRepo, BrokerOrderRow, RunBrokerRepo } from './repo-types'

export interface IntakeDeps {
  repos: {
    brokerOrderRepo: BrokerOrderRepo; brokerFillRepo: BrokerFillRepo; runBrokerRepo: RunBrokerRepo
    pendingRepo: Pick<PendingRepo, 'insertMany'>; vrPendingRepo: Pick<VrPendingRepo, 'insertMany'>; ibPendingRepo: Pick<IbPendingRepo, 'insertMany'>
  }
  log: (line: string) => void
}

/** True when the stored executions do not add up to the order's final filled shares: the order is not taken, so the next sync reads them again. */
export function fillsShortOf(order: Pick<BrokerOrderRow, 'filledShares'>, fills: readonly Pick<BrokerFillRow, 'shares'>[]): boolean {
  return fills.reduce((n, f) => n + f.shares, 0) !== order.filledShares
}

const FILL_UNIQUE = '_broker_fill_unique'

/** The order's pending rows, one by one when a batch hits the broker fill key: a row that is already there counts as written. */
async function insertRows<T>(rows: T[], insert: (rows: T[]) => Promise<number[]>): Promise<number> {
  try {
    return (await insert(rows)).length
  } catch (e) {
    if (!isDuplicateKey(e, FILL_UNIQUE)) throw e
  }
  let written = 0
  for (const row of rows) {
    try {
      written += (await insert([row])).length
    } catch (e) {
      if (!isDuplicateKey(e, FILL_UNIQUE)) throw e
    }
  }
  return written
}

/**
 * Takes a final order of a run into the run's Pending as broker rows: one row per price, dated by the order's trade date. Leaves an order untaken (one log line) whose stored executions do not add up to its filled shares. Skips (one log line, and the order is
 * taken so it is not read again) an order of type other and one whose run is closed. The rows are written under the run's lock and the order is
 * marked taken after them, so a failed write is tried again and the unique broker fill key stops a second write. Answers the rows written.
 */
export async function takeIn(deps: IntakeDeps, order: BrokerOrderRow, runId: number): Promise<number> {
  const { brokerOrderRepo, brokerFillRepo, runBrokerRepo } = deps.repos
  const tag = `broker order ${order.ticker} ${order.brokerOrderDate} #${order.brokerOrderNo}`
  const skip = async (why: string): Promise<number> => {
    deps.log(`${tag} not taken in: ${why}`)
    await brokerOrderRepo.markTaken(order.id)
    return 0
  }
  const short = (o: BrokerOrderRow, fills: readonly BrokerFillRow[]): boolean => {
    if (!fillsShortOf(o, fills)) return false
    deps.log(`${tag}: stored fills ${fills.reduce((n, f) => n + f.shares, 0)} of ${o.filledShares} shares, left for the next sync`)
    return true
  }
  const early = await brokerFillRepo.forOrder(order.id)
  if (short(order, early)) return 0
  if (early.length === 0) {
    await brokerOrderRepo.markTaken(order.id)
    return 0
  }
  if (order.type === 'other') return skip('type other')
  const run = (await runBrokerRepo.runsOnAccount(order.accountId)).find((r) => r.runId === runId)
  if (run === undefined || run.status === 'closed') return skip(`run #${runId} is closed`)
  return withRunLock(runId, async () => {
    const fresh = await brokerOrderRepo.get(order.id)
    if (fresh === null || fresh.takenAt !== null) return 0
    // The count may have risen, with more executions stored, since the snapshot: the fills are read again under the lock and checked against the fresh row.
    const fills = await brokerFillRepo.forOrder(order.id)
    if (short(fresh, fills)) return 0
    const groups = groupFills(fresh, fills)
    if (!feeKnown(fresh)) deps.log(`${tag}: fee not known, the rows carry the run's cost rate`)
    const { pendingRepo, vrPendingRepo, ibPendingRepo } = deps.repos
    let written: number
    if (run.strategyKey === 'mean-reversion') written = await insertRows(mrRowsOf(runId, fresh, groups), (r) => pendingRepo.insertMany(r))
    else if (run.strategyKey === 'value-rebalancing') written = await insertRows(vrRowsOf(runId, fresh, groups), (r) => vrPendingRepo.insertMany(r))
    else if (run.strategyKey === 'infinite-buying') written = await insertRows(ibRowsOf(runId, fresh, groups), (r) => ibPendingRepo.insertMany(r))
    else return skip(`strategy ${run.strategyKey} takes no broker rows`)
    await brokerOrderRepo.markTaken(order.id)
    return written
  })
}
