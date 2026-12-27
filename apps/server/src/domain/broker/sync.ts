import { centsFromUsd, type ISODate } from '@st/core'
import type { Execution, PlatformSession } from '@st/brokers'
import type { BrokerAccountRow, BrokerFillRow, BrokerOrderRow } from './repo-types'
import { readAccount, readFrom, sessionDayOf } from './account-read'
import { finalityOf, reservationFinality } from './finality'
import { feeKnown } from './pending-rows'
import { kindOf } from './error-kind'
import { fillsShortOf, takeIn, type IntakeDeps } from './intake'
import { storeRead, type LateFill } from './order-store'
import { rerouteAtFinality } from './routing'

export interface SyncResult { from: ISODate; final: number; waiting: { runId: number; ticker: string; n: number }[]; asks: { orderId: number }[]; late: LateFill[] }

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

/**
 * Reads the executions of a final order and stores them. `fractional`: a fractional execution (the order is left out and taken); `short`: the stored
 * executions do not add up to the order's filled shares (logged; the order stays untaken, so the next sync reads them again).
 */
async function storeFills(deps: IntakeDeps, session: Session, order: BrokerOrderRow, nowMs: number): Promise<'ok' | 'fractional' | 'short'> {
  if (order.filledShares <= 0 || order.brokerOrderNo === null || order.brokerOrderDate === null) return 'ok'
  const tag = `broker order ${order.ticker} ${order.brokerOrderDate} #${order.brokerOrderNo}`
  const executions = await session.executions({ orderNo: order.brokerOrderNo, orderDate: order.brokerOrderDate })
  if (executions.some((e) => e.fraction)) {
    deps.log(`${tag} not taken in: fractional execution`)
    return 'fractional'
  }
  const stored = await deps.repos.brokerFillRepo.putMany(order.id, fillRowsOf(order, executions, nowMs))
  if (!fillsShortOf(order, stored)) return 'ok'
  deps.log(`${tag}: stored fills ${stored.reduce((n, f) => n + f.shares, 0)} of ${order.filledShares} shares, left for the next sync`)
  return 'short'
}

/**
 * One read of an account: store what the broker shows, mark what became final, then take each final untaken order in by its route.
 * `run` takes the order into its run; `wait` with fills becomes an ask (left untaken for the answer), `wait` without fills becomes `none`;
 * `none` and `personal` are taken. An order whose stored executions fall short of its filled shares stays untaken and is read again. An order that fails is logged and left for the next sync.
 * `lastRead` is the day of the account's last good read; the result's `from` is the first day read.
 */
export async function syncAccount(
  deps: IntakeDeps & { now: () => number }, account: Pick<BrokerAccountRow, 'id' | 'platform'>, session: Session, reason: 'sweep' | 'startup',
  lastRead: ISODate | null = null,
): Promise<SyncResult> {
  const repo = deps.repos.brokerOrderRepo
  const nowMs = deps.now()
  const day = sessionDayOf(nowMs)
  const open = (await repo.notFinal(account.id)).filter((r) => r.kind === 'order').map((r) => r.brokerOrderDate ?? r.tradeDate).sort()
  const from = readFrom(day, open[0] ?? null, reason, lastRead)
  const read = await readAccount(session, day, from)
  const late = await storeRead(deps, account.id, read)
  const result: SyncResult = { from, final: await settleFinality(deps, account.id, day, nowMs), waiting: [], asks: [], late }
  const fractions = new Map(read.orders.map((o) => [`${o.ref.orderDate}|${o.ref.orderNo}`, o.fraction]))

  for (const order of await repo.finalUntaken(account.id)) {
    try {
      if (order.route === 'asked') {
        // An ask is never sent twice; its executions are read again only while they fall short of the (possibly higher) filled shares.
        if (fillsShortOf(order, await deps.repos.brokerFillRepo.forOrder(order.id))) await storeFills(deps, session, order, nowMs)
        continue
      }
      const stored = await storeFills(deps, session, order, nowMs)
      if (stored === 'short') continue
      if (stored === 'fractional') {
        await repo.markTaken(order.id)
        continue
      }
      const { route, runId } = await rerouteAtFinality(deps, order, fractions.get(`${order.brokerOrderDate}|${order.brokerOrderNo}`) ?? null)
      if (route === 'run' && runId !== null) {
        const n = await takeIn(deps, (await repo.get(order.id))!, runId)
        const w = result.waiting.find((x) => x.runId === runId)
        if (n > 0 && w) w.n += n
        else if (n > 0) result.waiting.push({ runId, ticker: order.ticker, n })
      } else if (route === 'wait' && order.filledShares > 0) {
        await repo.setRoute(order.id, 'asked', null)
        result.asks.push({ orderId: order.id })
      } else {
        if (route === 'wait') await repo.setRoute(order.id, 'none', null)
        await repo.markTaken(order.id)
      }
    } catch (e) {
      deps.log(`broker order ${order.ticker} ${order.brokerOrderDate} #${order.brokerOrderNo}: sync failed: ${kindOf(e)}`)
    }
  }
  return result
}
