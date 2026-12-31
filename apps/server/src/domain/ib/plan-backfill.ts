import { isTakeProfitLimit, type IbOrder } from '@st/strategies/infinite-buying'
import { wire } from './day-log'
import { splitOrders } from './day-plan'
import { isLoggedRefSource, loggedPrice, loggedSeq } from './log-light'
import { orderDto } from './order-wire'
import type { IbDayLogRepo, IbDayLogRow, IbDayPlanRepo, IbPlanPrice, IbSentRow, NewIbDayPart } from './repo-types'
import { ordersOf } from './sent-orders'

/** The price of a logged state's `ref`, which keeps no moment; null for a missing or unreadable one. */
function priceOfState(stateJson: string): IbPlanPrice | null {
  try {
    const ref = (JSON.parse(stateJson) as { ref?: { price?: unknown; source?: unknown } | null } | null)?.ref
    const { price: text, source } = ref ?? {}
    const price = typeof text === 'string' ? loggedPrice(text) : null
    if (price === null || typeof source !== 'string' || !isLoggedRefSource(source)) return null
    return { price, source, at: null, candle: null }
  } catch {
    return null
  }
}

// What the take-profit judgement folds rows by (`partsOf` in `packages/strategies/src/ib/take-profit.ts`): the placed limit take-profit.
const placedTakeProfit = (orders: readonly IbOrder[] | null): IbOrder | null =>
  orders?.find((o) => isTakeProfitLimit(o) && o.price !== null && !o.remarks.includes('above-range') && !o.remarks.includes('below-range')) ?? null

/**
 * Since when the newest row's take-profit has been at the broker: the moment of the first row of the unbroken series, ending at the newest, of
 * one cycle number and an equal placed take-profit (side, type, price, shares), as `partsOf` in `take-profit.ts` folds them. A row with no
 * placed take-profit, or that cannot be read, is in no series. `rows`: the day's sent rows, ascending id. Undefined with no series.
 */
export function takeProfitSince(rows: readonly Pick<IbSentRow, 'sentAt' | 'cycleSeq' | 'ordersJson'>[]): number | undefined {
  const newest = rows.at(-1)
  const kept = newest && placedTakeProfit(ordersOf(newest.ordersJson))
  if (!newest || !kept) return undefined
  let since = newest.sentAt
  for (const row of [...rows].reverse()) {
    const own = placedTakeProfit(ordersOf(row.ordersJson))
    if (row.cycleSeq !== newest.cycleSeq || own === null || own.side !== kept.side || own.price !== kept.price || own.shares !== kept.shares) break
    since = row.sentAt
  }
  return since
}

/**
 * The two parts of a sent row: the close part fixed `at`, the limit part `limitAt` (`takeProfitSince`). Orders that cannot be read go whole
 * into the close part, beside an empty limit part, so that the day reads as one with no readable orders.
 */
export function partsOfLogRow(row: IbDayLogRow, at: number, limitAt: number = at): NewIbDayPart[] {
  const orders = ordersOf(row.ordersJson)
  const split = orders === null ? null : splitOrders(orders)
  const texts = split === null ? { limit: '[]', close: row.ordersJson } : { limit: wire(split.limit.map(orderDto)), close: wire(split.close.map(orderDto)) }
  const common = {
    runId: row.runId, tradeDate: row.tradeDate, cycleSeq: loggedSeq(row.stateJson), price: priceOfState(row.stateJson),
    stateJson: row.stateJson, explainJson: row.explainJson, engineVersion: row.engineVersion,
  }
  return (['limit', 'close'] as const).map((part) => ({ ...common, part, ordersJson: texts[part], fixedAt: part === 'limit' ? limitAt : at }))
}

export interface IbBackfillRepos {
  ibDayLogRepo: Pick<IbDayLogRepo, 'unplanned' | 'get' | 'sentForDates'>
  ibDayPlanRepo: Pick<IbDayPlanRepo, 'backfill'>
}

/**
 * Gives every day with a sent row and no part its two parts, from its newest sent row (the limit part's moment: `takeProfitSince`); the
 * count of parts written. It writes nothing else and
 * sends nothing. A day that fails is logged and the others go on. Only on the top-level repositories, never inside an open transaction.
 */
export async function backfillDayPlans(repos: IbBackfillRepos, log: (msg: string) => void): Promise<number> {
  let written = 0
  for (const { id, runId, tradeDate, at } of await repos.ibDayLogRepo.unplanned()) {
    try {
      const row = await repos.ibDayLogRepo.get(runId, id)
      if (row === null) continue
      const since = takeProfitSince(await repos.ibDayLogRepo.sentForDates(runId, [tradeDate]))
      written += await repos.ibDayPlanRepo.backfill(partsOfLogRow(row, at, since))
    } catch (e) {
      log(`ib day plan not written: run ${runId}, ${tradeDate}: ${String(e)}`)
    }
  }
  return written
}
