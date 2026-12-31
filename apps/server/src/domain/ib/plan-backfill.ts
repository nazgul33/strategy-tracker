import { wire } from './day-log'
import { splitOrders } from './day-plan'
import { isLoggedRefSource, loggedPrice, loggedSeq } from './log-light'
import { orderDto } from './order-wire'
import type { IbDayLogRepo, IbDayLogRow, IbDayPlanRepo, IbPlanPrice, NewIbDayPart } from './repo-types'
import { ordersOf, SENT_KINDS, takeProfitSince } from './sent-orders'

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
  ibDayLogRepo: Pick<IbDayLogRepo, 'unplanned' | 'get' | 'listForDate'>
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
      const sent = (await repos.ibDayLogRepo.listForDate(runId, tradeDate)).filter((r) => (SENT_KINDS as readonly string[]).includes(r.kind))
      const since = takeProfitSince(sent.map((r) => ({ sentAt: r.at, cycleSeq: loggedSeq(r.stateJson), orders: ordersOf(r.ordersJson) })))
      written += await repos.ibDayPlanRepo.backfill(partsOfLogRow(row, at, since))
    } catch (e) {
      log(`ib day plan not written: run ${runId}, ${tradeDate}: ${String(e)}`)
    }
  }
  return written
}
