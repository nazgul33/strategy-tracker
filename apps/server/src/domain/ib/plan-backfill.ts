import { wire } from './day-log'
import { splitOrders } from './day-plan'
import { loggedSeq } from './log-light'
import { orderDto } from './order-wire'
import type { IbDayLogRepo, IbDayLogRow, IbDayPlanRepo, IbPlanPrice, IbPlanPriceSource, NewIbDayPart } from './repo-types'
import { ordersOf } from './sent-orders'

// The sources a logged state's `ref` may name; keyed so that a source the state gains fails the typecheck until it is listed.
const REF_SOURCES: Record<Exclude<IbPlanPriceSource, 'candle'>, true> = { premarket: true, regular: true, 'last-close': true, 'provisional-close': true }

/** The price of a logged state's `ref`, which keeps no moment; null for a missing or unreadable one. */
function priceOfState(stateJson: string): IbPlanPrice | null {
  try {
    const ref = (JSON.parse(stateJson) as { ref?: { price?: unknown; source?: unknown } | null } | null)?.ref
    const { price, source } = ref ?? {}
    if (typeof price !== 'string' || !/^\d+$/.test(price) || typeof source !== 'string' || !Object.hasOwn(REF_SOURCES, source)) return null
    return { price: BigInt(price), source: source as IbPlanPriceSource, at: null, candle: null }
  } catch {
    return null
  }
}

/**
 * The two parts of a sent row, both fixed `at`. Orders that cannot be read go whole into the close part, beside an empty limit part, so that the
 * day reads as one with no readable orders.
 */
export function partsOfLogRow(row: IbDayLogRow, at: number): NewIbDayPart[] {
  const orders = ordersOf(row.ordersJson)
  const split = orders === null ? null : splitOrders(orders)
  const texts = split === null ? { limit: '[]', close: row.ordersJson } : { limit: wire(split.limit.map(orderDto)), close: wire(split.close.map(orderDto)) }
  const common = {
    runId: row.runId, tradeDate: row.tradeDate, cycleSeq: loggedSeq(row.stateJson), price: priceOfState(row.stateJson),
    stateJson: row.stateJson, explainJson: row.explainJson, engineVersion: row.engineVersion, fixedAt: at,
  }
  return (['limit', 'close'] as const).map((part) => ({ ...common, part, ordersJson: texts[part] }))
}

export interface IbBackfillRepos {
  ibDayLogRepo: Pick<IbDayLogRepo, 'unplanned' | 'get'>
  ibDayPlanRepo: Pick<IbDayPlanRepo, 'backfill'>
}

/**
 * Gives every day with a sent row and no part its two parts, from its newest sent row; the count of parts written. It writes nothing else and
 * sends nothing. A day that fails is logged and the others go on. Only on the top-level repositories, never inside an open transaction.
 */
export async function backfillDayPlans(repos: IbBackfillRepos, log: (msg: string) => void): Promise<number> {
  let written = 0
  for (const { id, runId, tradeDate, at } of await repos.ibDayLogRepo.unplanned()) {
    try {
      const row = await repos.ibDayLogRepo.get(runId, id)
      if (row !== null) written += await repos.ibDayPlanRepo.backfill(partsOfLogRow(row, at))
    } catch (e) {
      log(`ib day plan not written: run ${runId}, ${tradeDate}: ${String(e)}`)
    }
  }
  return written
}
