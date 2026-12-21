import { sql } from 'drizzle-orm'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'

let seq = 0

/**
 * A real `broker_fills` row for a test that needs a broker fill id: a retired account (so no list shows it) with one order and one execution.
 * Answers the fill's id.
 */
export async function insertBrokerFill(db: Db, o: { shares?: number; price?: bigint; execNo?: string } = {}): Promise<number> {
  const tag = `${process.pid}-${Date.now()}-${seq++}`
  const shares = o.shares ?? 3
  const price = o.price ?? 100_000n
  const [acc] = await db.insert(s.brokerAccounts).values({
    nickname: `fill-helper-${tag}`, platform: 'meritz', accountLast4: '0000', secretsEnc: '', settingsJson: '{"fields":{},"secretKeys":[]}', retiredAt: sql`now()` as unknown as string,
  })
  const [ord] = await db.insert(s.brokerOrders).values({
    accountId: acc.insertId, kind: 'order', tradeDate: '2026-12-18', origin: 'owner', ticker: 'HELP', orderExchange: '0066', side: 'buy', type: 'limit',
    price, shares, status: 'filled', filledShares: shares, brokerOrderNo: tag, brokerOrderDate: '2026-12-18', route: 'none',
  })
  const [fill] = await db.insert(s.brokerFills).values({
    brokerOrderId: ord.insertId, execNo: o.execNo ?? '1', shares, price, filledAt: sql`from_unixtime(1797627600)` as unknown as string,
  })
  return fill.insertId
}
