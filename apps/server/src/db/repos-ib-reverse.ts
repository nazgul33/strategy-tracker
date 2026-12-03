import { and, desc, eq, gte, lt, min } from 'drizzle-orm'
import * as s from './schema'
import type { Db, Tx } from './db-type'
import type { IbReverseChangeRepo, IbReverseRewrite } from '../domain/ib/repo-types'

export function getIbReverseRepo(db: Db): IbReverseChangeRepo {
  return {
    async listForRun(runId) {
      return db.select().from(s.ibReverseChanges).where(eq(s.ibReverseChanges.runId, runId))
        .orderBy(s.ibReverseChanges.cycleId, s.ibReverseChanges.effectiveOn, s.ibReverseChanges.id)
    },
    async takeBack(runId, cycleId, effectiveOn, runTenths, runOnPrice) {
      return db.transaction(async (tx) => {
        const rows = s.ibReverseChanges
        const [res] = await tx.delete(rows).where(and(eq(rows.runId, runId), eq(rows.cycleId, cycleId), eq(rows.effectiveOn, effectiveOn)))
        if (res.affectedRows === 0) return false
        await tx.update(s.ibRuns).set({ reverseAboveTenths: runTenths, reverseOnPrice: runOnPrice }).where(eq(s.ibRuns.runId, runId))
        return true
      })
    },
  }
}

/**
 * The cycle's rows dated on or after `rewrite.from` are deleted and `rewrite.rows` are inserted, inside the caller's transaction. Throws for a
 * cycle that is not a cycle of `runId`, a row of another run or cycle, and a row dated before `from`: nothing has been written then.
 */
export async function rewriteReverseChanges(tx: Tx, runId: number, rewrite: IbReverseRewrite): Promise<void> {
  if (rewrite.runId !== runId) throw new Error(`ib reverse rewrite for run ${rewrite.runId} was given with the settings of run ${runId}`)
  const cycle = await tx.select({ id: s.ibCycles.id }).from(s.ibCycles).where(and(eq(s.ibCycles.id, rewrite.cycleId), eq(s.ibCycles.runId, runId)))
  if (cycle.length === 0) throw new Error(`ib reverse rewrite names cycle ${rewrite.cycleId}, which is not a cycle of run ${runId}`)
  for (const r of rewrite.rows) {
    if (r.runId !== runId || r.cycleId !== rewrite.cycleId) throw new Error('ib reverse rewrite has a row of another run or cycle')
    if (r.effectiveOn < rewrite.from) throw new Error(`ib reverse rewrite has a row dated ${r.effectiveOn}, before ${rewrite.from}`)
  }
  const rows = s.ibReverseChanges
  // Intended: the rewritten rows get new ids and created_at; nothing reads either across a save, the rows are a snapshot of the settings from their day.
  await tx.delete(rows).where(and(eq(rows.cycleId, rewrite.cycleId), gte(rows.effectiveOn, rewrite.from)))
  if (rewrite.rows.length > 0) {
    await tx.insert(rows).values(rewrite.rows.map((r) => ({
      runId, cycleId: r.cycleId, effectiveOn: r.effectiveOn, reverseAboveTenths: r.reverseAboveTenths, reverseOnPrice: r.reverseOnPrice,
    })))
  }
}

/**
 * The cycle (of `runId`) with the greatest seq below `cycleId`'s is the reopened one: its rows dated on or after the oldest row of `cycleId`
 * are deleted, then `cycle_id` of `cycleId`'s rows is set to it. No earlier cycle: the rows are deleted. A cycle of another run: nothing.
 * Call it inside the transaction that deletes the cycle row, before that delete.
 */
export async function moveReverseChangesOnDelete(tx: Tx, runId: number, cycleId: number): Promise<void> {
  const own = await tx.select({ seq: s.ibCycles.seq }).from(s.ibCycles).where(and(eq(s.ibCycles.id, cycleId), eq(s.ibCycles.runId, runId)))
  if (own.length === 0) return
  const rows = s.ibReverseChanges
  const [oldest] = await tx.select({ day: min(rows.effectiveOn) }).from(rows).where(eq(rows.cycleId, cycleId))
  if (oldest?.day == null) return
  const before = await tx.select({ id: s.ibCycles.id }).from(s.ibCycles)
    .where(and(eq(s.ibCycles.runId, runId), lt(s.ibCycles.seq, own[0]!.seq))).orderBy(desc(s.ibCycles.seq)).limit(1)
  if (before.length === 0) {
    await tx.delete(rows).where(eq(rows.cycleId, cycleId))
    return
  }
  const to = before[0]!.id
  await tx.delete(rows).where(and(eq(rows.cycleId, to), gte(rows.effectiveOn, oldest.day)))
  await tx.update(rows).set({ cycleId: to }).where(eq(rows.cycleId, cycleId))
}
