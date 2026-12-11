import type { ISODate } from '@st/core'
import type { BookingDeps } from './booking'
import type { OrderRecord } from './repo-types'
import { assertOpen } from './require-run'
import { withRunLock } from './run-lock'

export function rollStale(tradeDate: ISODate, deps: BookingDeps): Promise<number> {
  return deps.repos.orderRepo.markStale(tradeDate)
}

export const CANCEL_REASONS = ['broker-filled', 'strategy-change', 'stale-price', 'other'] as const

// Under the run lock, so a close waits for a cancel already running and a cancel queued after it sees `closed`
// and is refused (`run-closed`) before the order is read. `rollStale` is a scheduled job, not an owner write: it is left as it was.
export async function cancelOrder(runId: number, orderId: number, reason: string, deps: BookingDeps): Promise<OrderRecord & { cancelReason: string }> {
  if (!(CANCEL_REASONS as readonly string[]).includes(reason)) throw new Error('invalid-reason')
  const repos = deps.repos
  return withRunLock(runId, async () => {
    const run = await repos.runRepo.get(runId)
    if (run) assertOpen(run)
    const order = await repos.orderRepo.get(orderId)
    if (!order || order.runId !== runId) throw new Error('order-not-found')
    if (order.status !== 'open') throw new Error('order-not-open')
    await repos.orderRepo.setStatus(orderId, 'cancelled', reason)
    return { ...order, status: 'cancelled' as const, cancelReason: reason }
  })
}
