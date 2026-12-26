import type { ISODate } from '@st/core'
import type { BookingDeps } from './booking'
import type { OrderRecord, OrderRepo } from '../repo-types'
import { assertOpen } from './require-run'
import { withRunLock } from '../run-lock'

export function rollStaleMr(tradeDate: ISODate, deps: BookingDeps): Promise<number> {
  return deps.repos.orderRepo.markStale(tradeDate)
}

export const CANCEL_REASONS = ['broker-filled', 'strategy-change', 'stale-price', 'other'] as const
export type CancelReason = (typeof CANCEL_REASONS)[number]

// Under the run lock, so a close waits for a cancel already running and a cancel queued after it sees `closed`
// and is refused (`run-closed`) before the order is read. `rollStaleMr` is a scheduled job, not an owner write: it is left as it was.
export async function cancelMrOrder(runId: number, orderId: number, reason: string, deps: BookingDeps): Promise<OrderRecord & { cancelReason: CancelReason }> {
  const valid = CANCEL_REASONS.find((r) => r === reason)
  if (valid === undefined) throw new Error('invalid-reason')
  const repos = deps.repos
  return withRunLock(runId, async () => {
    const run = await repos.runRepo.get(runId)
    if (run) assertOpen(run)
    const order = await repos.orderRepo.get(orderId)
    if (!order || order.runId !== runId) throw new Error('order-not-found')
    if (order.status !== 'open') throw new Error('order-not-open')
    await repos.orderRepo.setStatus(orderId, 'cancelled', valid)
    return { ...order, status: 'cancelled' as const, cancelReason: valid }
  })
}

// Closing a run cancels its open orders, on any date, with this reason (one of `CANCEL_REASONS`, so nothing switching on the reasons meets a new one).
export const CLOSE_CANCEL_REASON = 'strategy-change' satisfies CancelReason

// Called by the status write, inside the run lock it already holds (never through `cancelMrOrder`, which takes that lock itself and refuses a closed run).
// Resolves to the number of orders cancelled; filled, stale and cancelled orders are untouched.
export async function cancelOpenMrOrders(repos: { orderRepo: Pick<OrderRepo, 'listForRun' | 'setStatus'> }, runId: number): Promise<number> {
  const open = (await repos.orderRepo.listForRun(runId)).filter((o) => o.status === 'open')
  for (const o of open) await repos.orderRepo.setStatus(o.id, 'cancelled', CLOSE_CANCEL_REASON)
  return open.length
}
