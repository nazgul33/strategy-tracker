import { and, desc, eq, gte, lt, min } from 'drizzle-orm'
import * as s from './schema'
import type { Db, Tx } from './db-type'
import type { IbReverseChangeRepo } from '../domain/ib/repo-types'

export function getIbReverseRepo(db: Db): IbReverseChangeRepo {
  return {
    async listForRun(runId) {
      return db.select().from(s.ibReverseChanges).where(eq(s.ibReverseChanges.runId, runId))
        .orderBy(s.ibReverseChanges.cycleId, s.ibReverseChanges.effectiveOn, s.ibReverseChanges.id)
    },
    async takeBack(runId, cycleId, effectiveOn, runTenths) {
      return db.transaction(async (tx) => {
        const rows = s.ibReverseChanges
        const [res] = await tx.delete(rows).where(and(eq(rows.runId, runId), eq(rows.cycleId, cycleId), eq(rows.effectiveOn, effectiveOn)))
        if (res.affectedRows === 0) return false
        await tx.update(s.ibRuns).set({ reverseAboveTenths: runTenths }).where(eq(s.ibRuns.runId, runId))
        return true
      })
    },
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
