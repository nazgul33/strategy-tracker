import { eq, and, count, sql } from 'drizzle-orm'
import * as s from './schema'
import type { Db } from './db-type'
import type { IbPendingRepo, IbPendingStatus } from '../domain/ib/repo-types'
import type { NewVisionDecision } from '../domain/vision-records-types'
import { freezeDecision, writeRecord } from '../domain/vision-records'
import { linkReads } from '../domain/capture-reads'
import { getVisionRecordRepos } from './repos-vision-records'
import { writeClosing } from './repos-ib-settle'

/** A row that was not waiting inside a transaction: the transaction rolls back and the repo answers null. */
class NotWaiting extends Error {}

/** A decision belongs to the run it is written for: anything else is a caller's bug, refused before anything is written. */
function checkDecision(runId: number, decision: NewVisionDecision | null) {
  if (decision !== null && decision.runId !== runId) throw new Error(`decision of run ${decision.runId} given for run ${runId}`)
}

export function getIbPendingRepo(db: Db): IbPendingRepo {
  // Every guarded write is one UPDATE ... WHERE status = 'pending', checked by affectedRows.
  const pendingWhere = (runId: number, id: number) =>
    and(eq(s.ibPendingFills.id, id), eq(s.ibPendingFills.runId, runId), eq(s.ibPendingFills.status, 'pending'))
  async function hasPendingWithStatus(captureId: number, status?: IbPendingStatus) {
    const rows = await db.select({ id: s.ibPendingFills.id }).from(s.ibPendingFills)
      .where(status === undefined ? eq(s.ibPendingFills.captureId, captureId) : and(eq(s.ibPendingFills.captureId, captureId), eq(s.ibPendingFills.status, status))).limit(1)
    return rows.length > 0
  }
  return {
    async listForRun(runId, status?) {
      return db.select().from(s.ibPendingFills)
        .where(status === undefined ? eq(s.ibPendingFills.runId, runId) : and(eq(s.ibPendingFills.runId, runId), eq(s.ibPendingFills.status, status)))
        .orderBy(s.ibPendingFills.filledOn, s.ibPendingFills.id)
    },
    async get(runId, id) {
      const rows = await db.select().from(s.ibPendingFills).where(and(eq(s.ibPendingFills.id, id), eq(s.ibPendingFills.runId, runId)))
      return rows[0] ?? null
    },
    async insertMany(rows, reads) {
      if (rows.length === 0 && (reads === undefined || reads.others.length === 0)) return []
      return db.transaction(async (tx) => {
        const ids: number[] = []
        for (const r of rows) {
          const [res] = await tx.insert(s.ibPendingFills).values({
            runId: r.runId, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee,
            filledOn: r.filledOn, dateRead: r.dateRead, dupPrice: r.dupPrice, orderPrice: r.orderPrice,
            detectedSide: r.side, detectedShares: r.shares, detectedPrice: r.price, detectedFee: r.fee, detectedFilledOn: r.filledOn,
            detectedAt: sql`now()`,
          })
          ids.push(res.insertId)
        }
        if (reads !== undefined) await getVisionRecordRepos(db).captureReadRepo.insertMany(tx, linkReads('ib', ids, reads))
        return ids
      })
    },
    async update(runId, id, p) {
      const [res] = await db.update(s.ibPendingFills)
        .set({ side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn, orderKind: p.orderKind })
        .where(pendingWhere(runId, id))
      return res.affectedRows > 0
    },
    async confirm(runId, id, fill, { record, closing }) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      checkDecision(runId, record.decision)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.ibPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return null
        const [ins] = await tx.insert(s.ibFills).values(fill)
        await writeRecord(tx, record)
        if (closing !== undefined) await writeClosing(tx, runId, closing)
        return ins.insertId
      })
    },
    async confirmMany(runId, items, closing) {
      const foreign = items.find((i) => i.fill.runId !== runId)
      if (foreign !== undefined) throw new Error(`confirmMany: fill.runId ${foreign.fill.runId} differs from runId ${runId}`)
      for (const i of items) checkDecision(runId, i.decision)
      if (items.length === 0) return []
      try {
        return await db.transaction(async (tx) => {
          const ids: number[] = []
          for (const { id, fill, decision } of items) {
            const [res] = await tx.update(s.ibPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
            if (res.affectedRows === 0) throw new NotWaiting()
            const [ins] = await tx.insert(s.ibFills).values(fill)
            if (decision !== null) await freezeDecision(tx, decision, false)
            ids.push(ins.insertId)
          }
          if (closing !== undefined) await writeClosing(tx, runId, closing)
          return ids
        })
      } catch (e) {
        if (e instanceof NotWaiting) return null
        throw e
      }
    },
    async reject(runId, id, { record }) {
      checkDecision(runId, record.decision)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.ibPendingFills).set({ status: 'rejected' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return false
        await writeRecord(tx, record)
        return true
      })
    },
    async countPending(runId) {
      const [r] = await db.select({ n: count() }).from(s.ibPendingFills)
        .where(and(eq(s.ibPendingFills.runId, runId), eq(s.ibPendingFills.status, 'pending')))
      return r?.n ?? 0
    },
    async hasPendingForCapture(captureId) { return hasPendingWithStatus(captureId, 'pending') },
    async hasAnyForCapture(captureId) { return hasPendingWithStatus(captureId) },
  }
}
