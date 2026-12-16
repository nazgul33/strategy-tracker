import { and, eq, gte, lte, ne, sql, count, sum, type SQL } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { decisionFromRow, readFromRow } from './repos-vision-records'
import type { PendingStrategy } from '../domain/vision-records-types'
import type { CallGroup, DecidedRead, MaskGroup, ReadGroup, VisionSummaryRepo } from '../domain/vision-summary'

const num = (v: unknown): number => Number(v ?? 0)

/** The accuracy summary's queries: the groups are counted in SQL, and only the decided reads (one row each) are loaded. */
export function getVisionSummaryRepos(db: DbOrTx) {
  const c = s.visionCalls
  const r = s.captureReads
  /** The strategy's read calls in the period; a call moved from VR's old rows (model `legacy`) is never counted. */
  const readCalls = (strategy: PendingStrategy, from: string | null, to: string | null): SQL =>
    and(eq(c.strategy, strategy), eq(c.purpose, 'read'), ne(c.model, 'legacy'), ...(from === null ? [] : [gte(c.calledAt, from)]), ...(to === null ? [] : [lte(c.calledAt, to)]))!

  const visionSummaryRepo: VisionSummaryRepo = {
    async callGroups(strategy, from, to): Promise<CallGroup[]> {
      const rows = await db.select({ model: c.model, promptVersion: c.promptVersion, outcome: c.outcome, calls: count(), fills: sum(c.fills), invalid: sum(c.invalid) })
        .from(c).where(readCalls(strategy, from, to)).groupBy(c.model, c.promptVersion, c.outcome)
      return rows.map((x) => ({ ...x, calls: num(x.calls), fills: num(x.fills), invalid: num(x.invalid) }))
    },
    async maskGroups(from, to): Promise<MaskGroup[]> {
      const rows = await db.select({ outcome: c.outcome, calls: count() }).from(c)
        .where(and(eq(c.purpose, 'mask'), ...(from === null ? [] : [gte(c.calledAt, from)]), ...(to === null ? [] : [lte(c.calledAt, to)])))
        .groupBy(c.outcome)
      return rows.map((x) => ({ outcome: x.outcome, calls: num(x.calls) }))
    },
    async readGroups(strategy, from, to): Promise<ReadGroup[]> {
      const rows = await db.select({
        model: c.model, promptVersion: c.promptVersion, disposition: r.disposition, reads: count(),
        dateNotRead: sum(sql`${r.filledOn} IS NULL`), feeNotRead: sum(sql`${r.fee} IS NULL`),
      }).from(r).innerJoin(c, eq(c.id, r.visionCallId))
        .where(and(readCalls(strategy, from, to), eq(r.legacy, false))).groupBy(c.model, c.promptVersion, r.disposition)
      return rows.map((x) => ({ ...x, reads: num(x.reads), dateNotRead: num(x.dateNotRead), feeNotRead: num(x.feeNotRead) }))
    },
    // Each read joins the decision with its highest id, the latest.
    async decidedReads(strategy, from, to): Promise<DecidedRead[]> {
      const rows = await db.select({ model: c.model, promptVersion: c.promptVersion, read: r, decision: s.visionReviews })
        .from(r).innerJoin(c, eq(c.id, r.visionCallId))
        .innerJoin(s.visionReviews, and(eq(s.visionReviews.readId, r.id), sql`${s.visionReviews.id} = (SELECT MAX(v2.id) FROM vision_reviews v2 WHERE v2.read_id = ${r.id})`))
        .where(and(readCalls(strategy, from, to), eq(r.legacy, false)))
      return rows.map((x) => ({ model: x.model, promptVersion: x.promptVersion, read: readFromRow(x.read), decision: decisionFromRow(x.decision) }))
    },
  }
  return { visionSummaryRepo }
}
