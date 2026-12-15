import { eq, and, desc, max, sql } from 'drizzle-orm'
import type { ISODate } from '@st/core'
import * as s from './schema'
import type { Db, DbOrTx, Tx } from './db-type'
import { IbDayChangedError, type IbClosing, type IbSettledDayRepo, type IbSettledHow, type IbSettleRecord, type IbSettleRepo, type IbSettleRow, type NewIbFill } from '../domain/ib/repo-types'

// The no-op update keeps a mark that is already there; unlike INSERT IGNORE it still refuses a bad value.
const markIn = (q: Pick<Db, 'insert'>, runId: number, tradeDate: string, how: IbSettledHow, settleId: number | null) =>
  q.insert(s.ibSettledDays).values({ runId, tradeDate, how, settleId }).onDuplicateKeyUpdate({ set: { runId: sql`${s.ibSettledDays.runId}` } })

const foreignFill = (runId: number, fills: NewIbFill[]) => {
  const foreign = fills.find((f) => f.runId !== runId)
  if (foreign !== undefined) throw new Error(`ib settle for run ${runId} was given a fill of run ${foreign.runId}`)
}

/**
 * The deletes, then the record, the fills and the marks that carry its id, then the record's high ids (the run's greatest fill and correction
 * ids after the deletes, 0 for none), all inside the caller's transaction. Nothing is written for no days, no fills and no deletes, unless the
 * record says it ended the cycle: that record is written even then, because it is what locks the cycle. A delete id that is not a fill of the
 * run throws `IbDayChangedError`; the caller's transaction rolls the deletes made so far back.
 */
export async function writeSettle(
  tx: Tx, runId: number, record: IbSettleRecord, days: { tradeDate: ISODate; how: IbSettledHow }[], fills: NewIbFill[], deleteIds: readonly number[] = [],
): Promise<{ settleId: number | null; fillIds: number[] }> {
  foreignFill(runId, fills)
  if (days.length === 0 && fills.length === 0 && deleteIds.length === 0 && !record.endedCycle) return { settleId: null, fillIds: [] }
  for (const id of new Set(deleteIds)) {
    const [res] = await tx.delete(s.ibFills).where(and(eq(s.ibFills.id, id), eq(s.ibFills.runId, runId)))
    if (res.affectedRows === 0) throw new IbDayChangedError()
  }
  const [rec] = await tx.insert(s.ibSettles).values({
    runId, cycleId: record.cycleId, how: record.how, endedCycle: record.endedCycle, fillHighId: 0, correctionHighId: 0,
  })
  const settleId = rec.insertId
  const fillIds: number[] = []
  for (const f of fills) {
    const [res] = await tx.insert(s.ibFills).values({ ...f, settleId })
    fillIds.push(res.insertId)
  }
  for (const d of days) await markIn(tx, runId, d.tradeDate, d.how, settleId)
  const [fillHigh] = await tx.select({ n: max(s.ibFills.id) }).from(s.ibFills).where(eq(s.ibFills.runId, runId))
  const [correctionHigh] = await tx.select({ n: max(s.ibCorrections.id) }).from(s.ibCorrections).where(eq(s.ibCorrections.runId, runId))
  await tx.update(s.ibSettles).set({ fillHighId: fillHigh?.n ?? 0, correctionHighId: correctionHigh?.n ?? 0 }).where(eq(s.ibSettles.id, settleId))
  return { settleId, fillIds }
}

/** The closing record of an accepted cycle end (decision 16), inside the write's own transaction. */
export const writeClosing = (tx: Tx, runId: number, closing: IbClosing) =>
  writeSettle(tx, runId, { cycleId: closing.cycleId, how: 'close', endedCycle: true }, closing.days.map((tradeDate) => ({ tradeDate, how: 'assumed' as const })), closing.fills)

export function getIbSettleRepos(db: DbOrTx): { ibSettledDayRepo: IbSettledDayRepo; ibSettleRepo: IbSettleRepo } {
  const ibSettledDayRepo = {
    async listForRun(runId) { return db.select().from(s.ibSettledDays).where(eq(s.ibSettledDays.runId, runId)).orderBy(s.ibSettledDays.tradeDate) },
    async mark(runId, tradeDate, how) { await markIn(db, runId, tradeDate, how, null) },
    async settle(runId, record, days, fills, deleteIds = []) {
      // `writeSettle` refuses a fill of another run and writes nothing for an empty settle; no transaction is opened for the latter.
      if (days.length === 0 && fills.length === 0 && deleteIds.length === 0 && !record.endedCycle) return { settleId: null, fillIds: [] }
      return db.transaction((tx) => writeSettle(tx, runId, record, days, fills, deleteIds))
    },
  } satisfies IbSettledDayRepo

  // The time is read by the database as epoch milliseconds, so that the connection's time zone does not matter.
  const rowOf = async (where: ReturnType<typeof and>): Promise<IbSettleRow | null> => {
    const [r] = await db.select({
      id: s.ibSettles.id, runId: s.ibSettles.runId, cycleId: s.ibSettles.cycleId, how: s.ibSettles.how, endedCycle: s.ibSettles.endedCycle,
      fillHighId: s.ibSettles.fillHighId, correctionHighId: s.ibSettles.correctionHighId, at: sql<string | number>`unix_timestamp(${s.ibSettles.createdAt}) * 1000`,
    }).from(s.ibSettles).where(where).orderBy(desc(s.ibSettles.id)).limit(1)
    if (r === undefined) return null
    const fills = await db.select({ id: s.ibFills.id }).from(s.ibFills).where(and(eq(s.ibFills.runId, r.runId), eq(s.ibFills.settleId, r.id))).orderBy(s.ibFills.id)
    const fillIds = fills.map((f) => f.id)
    return { ...r, at: Number(r.at), fillCount: fillIds.length, fillIds }
  }
  const ibSettleRepo = {
    latestForCycle(runId, cycleId) { return rowOf(and(eq(s.ibSettles.runId, runId), eq(s.ibSettles.cycleId, cycleId))) },
    get(runId, id) { return rowOf(and(eq(s.ibSettles.runId, runId), eq(s.ibSettles.id, id))) },
    async undo(runId, id) {
      return db.transaction(async (tx) => {
        const has = await tx.select({ id: s.ibSettles.id }).from(s.ibSettles).where(and(eq(s.ibSettles.runId, runId), eq(s.ibSettles.id, id)))
        if (has.length === 0) return false
        await tx.delete(s.ibFills).where(and(eq(s.ibFills.runId, runId), eq(s.ibFills.settleId, id)))
        await tx.delete(s.ibSettledDays).where(and(eq(s.ibSettledDays.runId, runId), eq(s.ibSettledDays.settleId, id)))
        await tx.delete(s.ibSettles).where(and(eq(s.ibSettles.runId, runId), eq(s.ibSettles.id, id)))
        return true
      })
    },
  } satisfies IbSettleRepo

  return { ibSettledDayRepo, ibSettleRepo }
}
