import type { OrderState, ReservationState } from '@st/brokers'
import { addDays, isTradingDay } from '@st/calendar'
import type { AccountRead } from './account-read'
import type { IntakeDeps } from './intake'
import { candidatesFor } from './routing'
import type { BrokerOrderPatch, BrokerOrderRow, BrokerOrderStatus, BrokerOrderType, BrokerRoute, NewBrokerOrder } from './repo-types'

export interface StoreDeps { repos: Pick<IntakeDeps['repos'], 'brokerOrderRepo' | 'runBrokerRepo'>; log: (line: string) => void }

/** A final order that Meritz later shows with `extra` more filled shares than the app stored. */
export interface LateFill { orderId: number; extra: number }

const PRICED = new Set<BrokerOrderType>(['limit', 'loc', 'loo'])

/** A priced type with no price cannot be stored (the table refuses it), so it is kept as type other. */
function storable(type: BrokerOrderType, price: bigint | null): BrokerOrderType {
  return PRICED.has(type) && price === null ? 'other' : type
}

async function routeOf(deps: StoreDeps, accountId: number, ticker: string, tradeDate: string): Promise<{ route: BrokerRoute; runId: number | null }> {
  const runs = await candidatesFor(deps.repos, accountId, ticker, tradeDate)
  if (runs.length === 1) return { route: 'run', runId: runs[0]!.runId }
  return { route: runs.length > 1 ? 'wait' : 'none', runId: null }
}

function reservationStatus(r: ReservationState): BrokerOrderStatus {
  if (r.cancelled) return 'cancelled'
  if (r.shares > 0 && r.filledShares >= r.shares) return 'filled'
  return r.filledShares > 0 ? 'partly' : 'open'
}

async function storeReservation(deps: StoreDeps, accountId: number, r: ReservationState): Promise<void> {
  const repo = deps.repos.brokerOrderRepo
  const status = reservationStatus(r)
  const known = await repo.byNumber(accountId, 'reservation', r.ref.date, r.ref.reservationNo)
  if (known !== null) {
    if (known.finalAt === null && (known.status !== status || known.filledShares !== r.filledShares)) await repo.update(known.id, { status, filledShares: r.filledShares })
    return
  }
  const type = storable(r.type, r.price)
  const { route, runId } = await routeOf(deps, accountId, r.ticker, r.ref.date)
  await repo.insert({
    accountId, runId, kind: 'reservation', parentId: null, strategy: null, tradeDate: r.ref.date, planRef: null, origin: 'owner', ticker: r.ticker,
    orderExchange: r.orderExchange, side: r.side, type, price: r.price, shares: r.shares, status, filledShares: r.filledShares,
    brokerOrderNo: r.ref.reservationNo, brokerOrderDate: r.ref.date, originalOrderNo: null, startsOn: r.firstDay, endsOn: r.lastDay, placedAt: null,
    route, refusalCode: null, refusalText: null, fee: null, feeShares: null,
  })
}

/** The one live reservation of the account that matches the daily order's ticker, side, type and price on its day; none when there are none or several. */
async function parentOf(deps: StoreDeps, accountId: number, o: Pick<NewBrokerOrder, 'ticker' | 'side' | 'type' | 'price' | 'tradeDate'>): Promise<number | null> {
  const live = await deps.repos.brokerOrderRepo.liveReservations(accountId, o.tradeDate)
  const same = live.filter((r) => r.ticker === o.ticker && r.side === o.side && r.type === o.type && r.price === o.price)
  return same.length === 1 ? same[0]!.id : null
}

function patchOf(row: BrokerOrderRow, o: OrderState): BrokerOrderPatch {
  const patch: BrokerOrderPatch = {}
  if (row.status !== o.status) patch.status = o.status
  if (row.filledShares !== o.filledShares) patch.filledShares = o.filledShares
  if (row.orderExchange === '' && o.orderExchange !== '') patch.orderExchange = o.orderExchange
  if (o.refusal !== null && row.refusalText !== o.refusal) patch.refusalText = o.refusal
  if (o.fee !== null && (row.fee !== o.fee || row.feeShares !== o.filledShares)) {
    patch.fee = o.fee
    patch.feeShares = o.filledShares
  }
  return patch
}

/**
 * A final order that reads back with more filled shares than stored. Taken in already: one log line, the broker's filled shares and status on the
 * row (so the same count is not reported again) and nothing else; the fills are not booked, so the owner is warned (`LateFill`). Not taken in yet:
 * nothing was booked, so the broker's count, status and fee (by the rule of `patchOf`: only from a read that carries one) go onto the row with one
 * log line and no warning; the sync reads the executions up to the new count and the normal intake books them. Never `final_at`, `taken_at` or the route.
 */
async function lateFillOf(deps: StoreDeps, known: BrokerOrderRow, o: OrderState): Promise<LateFill | null> {
  if (o.filledShares <= known.filledShares) return null
  const extra = o.filledShares - known.filledShares
  const tag = `broker order ${o.ticker} ${o.ref.orderDate} #${o.ref.orderNo}`
  if (known.takenAt === null) {
    const { status, filledShares, fee, feeShares } = patchOf(known, o)
    deps.log(`${tag}: ${extra} more shares filled before it was taken in`)
    await deps.repos.brokerOrderRepo.update(known.id, {
      ...(status === undefined ? {} : { status }), ...(filledShares === undefined ? {} : { filledShares }),
      ...(fee === undefined ? {} : { fee }), ...(feeShares === undefined ? {} : { feeShares }),
    })
    return null
  }
  deps.log(`${tag}: ${extra} more shares filled after it was final`)
  await deps.repos.brokerOrderRepo.update(known.id, { filledShares: o.filledShares, ...(known.status === o.status ? {} : { status: o.status }) })
  return { orderId: known.id, extra }
}

/**
 * Meritz has no order id that is unique across days: an order is its order date and number. A new read of an order that is not stored under its own
 * date is still one order when the account has an order of the same number, ticker, side, shares, type and price on the day before or after; that row
 * is answered (with one log line) and updated like a known order. Anything less exact is a new order.
 */
async function sameOnAdjacentDate(deps: StoreDeps, accountId: number, o: OrderState, type: BrokerOrderType): Promise<BrokerOrderRow | null> {
  const near = await deps.repos.brokerOrderRepo.byNumberOnDates(accountId, o.ref.orderNo, [addDays(o.ref.orderDate, -1), addDays(o.ref.orderDate, 1)])
  const same = near.find((r) => r.ticker === o.ticker && r.side === o.side && r.shares === o.shares && r.type === type && r.price === o.price)
  if (same) deps.log(`broker order ${o.ticker} ${o.ref.orderDate} #${o.ref.orderNo}: same order as the one stored under ${same.brokerOrderDate}`)
  return same ?? null
}

async function storeOrder(deps: StoreDeps, accountId: number, o: OrderState): Promise<LateFill | null> {
  const repo = deps.repos.brokerOrderRepo
  const type = storable(o.type, o.price)
  const known = (await repo.byNumber(accountId, 'order', o.ref.orderDate, o.ref.orderNo)) ?? (await sameOnAdjacentDate(deps, accountId, o, type))
  if (known !== null) {
    if (known.finalAt !== null) return lateFillOf(deps, known, o)
    const patch = patchOf(known, o)
    if (Object.keys(patch).length > 0) await repo.update(known.id, patch)
    return null
  }
  const tradeDate = o.ref.orderDate
  const tag = `broker order ${o.ticker} ${o.ref.orderDate} #${o.ref.orderNo}`
  if (!isTradingDay(tradeDate)) deps.log(`${tag}: order date is not a NYSE trading day`)
  let routed: { route: BrokerRoute; runId: number | null }
  if (o.fraction) {
    deps.log(`${tag} not taken in: fractional`)
    routed = { route: 'none', runId: null }
  } else if (type === 'other') {
    deps.log(`${tag} not taken in: type ${o.type === 'other' ? 'other' : o.type + ' without a price'}`)
    routed = { route: 'none', runId: null }
  } else {
    routed = await routeOf(deps, accountId, o.ticker, tradeDate)
  }
  const row: NewBrokerOrder = {
    accountId, runId: routed.runId, kind: 'order', parentId: null, strategy: null, tradeDate, planRef: null, origin: 'owner', ticker: o.ticker,
    orderExchange: o.orderExchange, side: o.side, type, price: o.price, shares: o.shares, status: o.status, filledShares: o.filledShares,
    brokerOrderNo: o.ref.orderNo, brokerOrderDate: o.ref.orderDate, originalOrderNo: o.originalOrderNo, startsOn: null, endsOn: null, placedAt: o.placedAtMs,
    route: routed.route, refusalCode: null, refusalText: o.refusal, fee: o.fee, feeShares: o.fee === null ? null : o.filledShares,
  }
  row.parentId = await parentOf(deps, accountId, row)
  await repo.insert(row)
  return null
}

/**
 * Writes a read into the account's rows. A new order is the owner's, routed at first sight by its candidate runs (one: that run; two or more:
 * wait; none, a fractional order or a type other: none) and linked to its reservation when exactly one matches. A known order that is not final
 * gets its status, filled shares, exchange, refusal and fee (with the filled shares the fee was seen at). A cancel row is not stored.
 * Answers the final orders that were taken in and now show more filled shares (`LateFill`).
 */
export async function storeRead(deps: StoreDeps, accountId: number, read: AccountRead): Promise<LateFill[]> {
  const late: LateFill[] = []
  for (const r of read.reservations) await storeReservation(deps, accountId, r)
  for (const o of read.orders) {
    if (o.kind === 'cancel') continue
    const l = await storeOrder(deps, accountId, o)
    if (l !== null) late.push(l)
  }
  return late
}
