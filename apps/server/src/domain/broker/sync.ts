import { centsFromUsd } from '@st/core'
import type { Execution, PlatformSession } from '@st/brokers'
import type { BrokerAccountRow, BrokerFillRow, BrokerOrderRow } from './repo-types'
import { readAccount, readFrom, sessionDayOf } from './account-read'
import { finalityOf, reservationFinality } from './finality'
import { feeKnown } from './pending-rows'
import { takeIn, type IntakeDeps } from './intake'
import { storeRead } from './order-store'

export interface SyncResult { final: number; waiting: { runId: number; ticker: string; n: number }[]; asks: { orderId: number }[] }

type Session = Pick<PlatformSession, 'todayOrders' | 'ordersBetween' | 'reservations' | 'executions'>

function fillRowsOf(order: BrokerOrderRow, executions: readonly Execution[], nowMs: number): Omit<BrokerFillRow, 'id' | 'brokerOrderId'>[] {
  const fee = feeKnown(order) ? centsFromUsd(order.fee!) : null
  return executions.map((e, i) => ({
    execNo: e.execNo, shares: e.shares, price: e.price, fee: i === 0 ? fee : null, filledAt: e.filledAtMs ?? order.placedAt ?? nowMs,
  }))
}

/** Marks what became final: orders by `finalityOf`, reservations by `reservationFinality`. Answers the number of orders that became final. */
async function settleFinality(deps: IntakeDeps, accountId: number, day: string, nowMs: number): Promise<number> {
  const repo = deps.repos.brokerOrderRepo
  let count = 0
  for (const row of await repo.notFinal(accountId)) {
    const f = row.kind === 'order' ? finalityOf(row, nowMs) : reservationFinality(row, day)
    if (!f.final) continue
    await repo.update(row.id, { ...(row.status === f.status ? {} : { status: f.status }), final: true })
    if (row.kind === 'order') count++
  }
  return count
}

/** Reads the executions of a final order once and stores them; false when the order has a fractional execution (it is then left out and taken). */
async function storeFills(deps: IntakeDeps, session: Session, order: BrokerOrderRow, nowMs: number): Promise<boolean> {
  if (order.filledShares <= 0 || order.brokerOrderNo === null || order.brokerOrderDate === null) return true
  const executions = await session.executions({ orderNo: order.brokerOrderNo, orderDate: order.brokerOrderDate })
  if (executions.some((e) => e.fraction)) {
    deps.log(`broker order ${order.ticker} ${order.brokerOrderDate} #${order.brokerOrderNo} not taken in: fractional execution`)
    return false
  }
  await deps.repos.brokerFillRepo.putMany(order.id, fillRowsOf(order, executions, nowMs))
  return true
}

/**
 * One read of an account: store what the broker shows, mark what became final, then take each final untaken order in by its route.
 * `run` takes the order into its run; `wait` with fills becomes an ask (left untaken for the answer), `wait` without fills becomes `none`;
 * `none` and `personal` are taken. An order that fails is logged and left for the next sync.
 */
export async function syncAccount(
  deps: IntakeDeps & { now: () => number }, account: Pick<BrokerAccountRow, 'id' | 'platform'>, session: Session, reason: 'sweep' | 'startup',
): Promise<SyncResult> {
  const repo = deps.repos.brokerOrderRepo
  const nowMs = deps.now()
  const day = sessionDayOf(nowMs)
  const open = (await repo.notFinal(account.id)).filter((r) => r.kind === 'order').map((r) => r.brokerOrderDate ?? r.tradeDate).sort()
  const read = await readAccount(session, day, readFrom(day, open[0] ?? null, reason))
  await storeRead(deps, account.id, read)
  const result: SyncResult = { final: await settleFinality(deps, account.id, day, nowMs), waiting: [], asks: [] }

  for (const order of await repo.finalUntaken(account.id)) {
    if (order.route === 'asked') continue
    try {
      if (!(await storeFills(deps, session, order, nowMs))) {
        await repo.markTaken(order.id)
        continue
      }
      if (order.route === 'run' && order.runId !== null) {
        const n = await takeIn(deps, (await repo.get(order.id))!, order.runId)
        const w = result.waiting.find((x) => x.runId === order.runId)
        if (n > 0 && w) w.n += n
        else if (n > 0) result.waiting.push({ runId: order.runId, ticker: order.ticker, n })
      } else if (order.route === 'wait' && order.filledShares > 0) {
        await repo.setRoute(order.id, 'asked', null)
        result.asks.push({ orderId: order.id })
      } else {
        if (order.route === 'wait') await repo.setRoute(order.id, 'none', null)
        await repo.markTaken(order.id)
      }
    } catch (e) {
      deps.log(`broker order ${order.ticker} ${order.brokerOrderDate} #${order.brokerOrderNo}: sync failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return result
}
