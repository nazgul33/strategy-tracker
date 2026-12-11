import type { Bucket, ClosedBucket, DayPlan, Notice, PlannedOrder, Run, RunState } from '@st/core'
import { bucketBudgetCents as coreBucketBudget, ceilCents, DEFAULT_MAX_AGE_DAYS, floorCents, formatUsd, nextBuyBucketIndex, roundDiv, sellTarget as coreSellTarget } from '@st/core'
import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'

export const MEAN_REVERSION = 'mean-reversion'

export interface MrParams {
  bucketCount: number
  tick: bigint
  maxAgeDays: number
}

export const DEFAULT_MR_PARAMS: MrParams = {
  bucketCount: 10,
  tick: 100n,
  maxAgeDays: DEFAULT_MAX_AGE_DAYS,
}

export function bucketBudgetCents(poolCents: number): number {
  return coreBucketBudget(poolCents)
}

export function buyShares(budgetCents: number, price: bigint): number {
  if (price <= 0n) return 0
  return Number((BigInt(budgetCents) * 100n) / price)
}

export function sellTarget(buyPrice: bigint, costPpm: number, shares: bigint): bigint {
  return coreSellTarget(buyPrice, costPpm, shares)
}

export const MILLION = 1_000_000n

export function buyLimit(lastClose: bigint, buyGapPpm: number): bigint {
  const raw = buyGapPpm === 0
    ? lastClose - 100n
    : (lastClose * (MILLION - BigInt(buyGapPpm))) / MILLION
  return ceilCents(raw)
}

export function sellLimit(buyPrice: bigint, costPpm: number, shares: number, sellGapPpm: number): bigint {
  if (sellGapPpm === 0) return sellTarget(buyPrice, costPpm, BigInt(shares))
  return floorCents((buyPrice * (MILLION + BigInt(sellGapPpm))) / MILLION)
}

export function stopPrice(buyPrice: bigint, cutLossPpm: number): bigint | null {
  if (cutLossPpm === 0) return null
  return floorCents((buyPrice * (MILLION - BigInt(cutLossPpm))) / MILLION)
}

/** The one age rule: the trading days after the buy date up to and including `tradeDate` (0 on or before the buy date, or with no buy date). */
export function bucketAge(filledOn: ISODate, tradeDate: ISODate): number {
  if (!filledOn || tradeDate <= filledOn) return 0
  let count = 0
  let cur = filledOn
  while (true) {
    const next = nextTradingDay(cur)
    if (next > tradeDate) break
    count++
    cur = next
    if (cur >= tradeDate) break
  }
  return count
}

export function ageBuckets(
  ages: Record<number, number>,
  tradeDate: ISODate,
  filledOnByIndex: Record<number, ISODate>,
): Record<number, number> {
  const out: Record<number, number> = { ...ages }
  for (const [idxStr, filledOn] of Object.entries(filledOnByIndex)) out[Number(idxStr)] = bucketAge(filledOn, tradeDate)
  return out
}

/**
 * The state as of trading day `tradeDate`: every `held` and `force_sell` bucket's age is derived from its buy date (`bucketAge`), and a `held`
 * bucket aged above `maxAgeDays` becomes `force_sell`. A pure function of the buckets and the day, so ageing twice, or after a pause or a failed
 * morning, gives the same state. A bucket with no buy date keeps its stored age.
 */
export function ageState(state: RunState, tradeDate: ISODate, maxAgeDays: number = DEFAULT_MR_PARAMS.maxAgeDays): RunState {
  const ages = { ...state.ages }
  const buckets = state.buckets.map((b) => {
    if (b.state === 'empty') return { ...b }
    const age = b.filledOn ? bucketAge(b.filledOn, tradeDate) : (ages[b.index] ?? 0)
    ages[b.index] = age
    return { ...b, state: b.state === 'held' && age > maxAgeDays ? 'force_sell' as const : b.state }
  })
  return { buckets, cashCents: state.cashCents, closed: state.closed.map((c) => ({ ...c })), ages }
}

export function computeOrders(
  run: Run,
  state: RunState,
  ctx: { lastClose: bigint },
  params: MrParams = DEFAULT_MR_PARAMS,
): DayPlan {
  const orders: PlannedOrder[] = []
  const skips: PlannedOrder[] = []
  const notices: Notice[] = []

  // BUY: next never-used empty bucket (closed buckets only as last resort)
  const nextBuy = nextBuyBucketIndex(state)
  if (nextBuy === null) {
    notices.push({ code: 'no-bucket-available' })
  } else {
    const limit = buyLimit(ctx.lastClose, run.buyGapPpm)
    const shares = buyShares(bucketBudgetCents(run.poolCents), limit)
    if (shares === 0) {
      notices.push({ code: 'shares-zero', params: { price: formatUsd(limit) } })
    } else {
      orders.push({ kind: 'buy_loc', bucketIndex: nextBuy, limitPrice: limit, shares })
    }
  }

  // held buckets: a target sell plus, when cut-loss is on, a day stop re-planned each morning
  let immediateStops = 0
  const held = state.buckets
    .filter((b) => b.state === 'held')
    .sort((a, b) => a.index - b.index)
  for (const b of held) {
    const target = sellLimit(b.buyPrice, run.costPpm, b.shares, run.sellGapPpm)
    const ageDays = state.ages[b.index] ?? 0
    orders.push({ kind: 'sell_loc', bucketIndex: b.index, limitPrice: target, shares: b.shares, ageDays })
    const stop = stopPrice(b.buyPrice, run.cutLossPpm)
    if (stop !== null) {
      orders.push({ kind: 'stop_sell', bucketIndex: b.index, limitPrice: stop, shares: b.shares, ageDays })
      if (stop >= ctx.lastClose) immediateStops++
    }
  }
  if (immediateStops > 0) notices.push({ code: 'cut-loss-immediate', params: { n: immediateStops } })

  // force_sell
  const forced = state.buckets
    .filter((b) => b.state === 'force_sell')
    .sort((a, b) => a.index - b.index)
  for (const b of forced) {
    orders.push({ kind: 'market_sell', bucketIndex: b.index, limitPrice: 0n, shares: b.shares, ageDays: state.ages[b.index] ?? 0 })
  }

  return { orders, skips, notices }
}

export interface ProgressView {
  heldCount: number
  cashCents: number
  exposureCents: number
  realizedCents: number
  winRate: number | null
}

function realizedCentsOfClosed(c: ClosedBucket): bigint {
  return roundDiv((c.soldPrice - c.buyPrice) * BigInt(c.shares), 100n) - BigInt(c.buyFeeCents + c.sellFeeCents)
}

export function progressView(state: RunState): ProgressView {
  const held = state.buckets.filter((b) => b.state !== 'empty')
  let exposure = 0n
  for (const b of held) exposure += roundDiv(b.buyPrice * BigInt(b.shares), 100n)
  let realized = 0n
  let wins = 0
  for (const c of state.closed) {
    const r = realizedCentsOfClosed(c)
    realized += r
    if (r > 0n) wins++
  }
  return {
    heldCount: held.length,
    cashCents: state.cashCents,
    exposureCents: Number(exposure),
    realizedCents: Number(realized),
    winRate: state.closed.length === 0 ? null : wins / state.closed.length,
  }
}


