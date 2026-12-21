import { eq, inArray, sql } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { brokerEvidenceOf, type BrokerEvidence, type BrokerEvidenceRepo, type BrokerOrderKind } from '../domain/pending-evidence'
import { etClock, todayEt } from '../domain/ny-time'

const f = s.brokerFills
const o = s.brokerOrders

export function getBrokerEvidenceRepos(db: DbOrTx): { brokerEvidenceRepo: BrokerEvidenceRepo } {
  const brokerEvidenceRepo: BrokerEvidenceRepo = {
    async forFills(ids) {
      const out = new Map<number, BrokerEvidence>()
      if (ids.length === 0) return out
      const found = await db.select({
        id: f.id, filledAt: sql<string | number>`unix_timestamp(${f.filledAt}) * 1000`, side: o.side, type: o.type, price: o.price, shares: o.shares,
        placedAt: sql<string | number | null>`unix_timestamp(${o.placedAt}) * 1000`,
      }).from(f).innerJoin(o, eq(o.id, f.brokerOrderId)).where(inArray(f.id, [...ids]))
      for (const r of found) {
        if (r.type === 'other') continue
        out.set(r.id, brokerEvidenceOf({
          brokerFillId: r.id, side: r.side, filledOn: todayEt(new Date(Number(r.filledAt))), type: r.type satisfies BrokerOrderKind,
          price: r.price, shares: r.shares, orderTime: r.placedAt === null ? null : etClock(new Date(Number(r.placedAt))),
        }))
      }
      return out
    },
  }
  return { brokerEvidenceRepo }
}
