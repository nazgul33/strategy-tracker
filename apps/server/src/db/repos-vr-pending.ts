import { eq, and, or, gte, desc, count } from 'drizzle-orm'
import * as s from './schema'
import type { Db, DbOrTx } from './db-type'
import { linkReads } from '../domain/capture-reads'
import { writeRecord } from '../domain/vision-records'
import type { DecisionRecord, IntakeReads, NewVisionDecision } from '../domain/vision-records-types'
import { getVisionRecordRepos } from './repos-vision-records'
import { shownValues } from './repos-vr-shown'
import { VR_REJECTED_LIMIT, VrPendingChangedError, type NewVrPending, type VrPendingRepo, type VrPendingStatus } from '../domain/vr/repo-types'

/** A decision belongs to the run it is written for: anything else is a caller's bug, refused before anything is written. */
function checkDecision(runId: number, decision: NewVisionDecision | null) {
  if (decision !== null && decision.runId !== runId) throw new Error(`decision of run ${decision.runId} given for run ${runId}`)
}

export function getVrPendingRepos(db: DbOrTx) {
  // Every guarded write is one UPDATE ... WHERE status = 'pending', checked by affectedRows.
  const pendingWhere = (runId: number, id: number) =>
    and(eq(s.vrPendingFills.id, id), eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'pending'))
  async function hasPendingWithStatus(captureId: number, status?: VrPendingStatus) {
    const rows = await db.select({ id: s.vrPendingFills.id }).from(s.vrPendingFills)
      .where(status === undefined ? eq(s.vrPendingFills.captureId, captureId) : and(eq(s.vrPendingFills.captureId, captureId), eq(s.vrPendingFills.status, status))).limit(1)
    return rows.length > 0
  }

  async function insertRows(tx: Pick<Db, 'insert'>, rows: NewVrPending[]) {
    const ids: number[] = []
    for (const r of rows) {
      const [res] = await tx.insert(s.vrPendingFills).values({
        runId: r.runId, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee,
        filledOn: r.filledOn, dateRead: r.dateRead, dupPrice: r.dupPrice, orderPrice: r.orderPrice,
        dupKind: r.dupKind ?? null, dupOn: r.dupOn ?? null, dupShares: r.dupShares ?? null, dupOrderPrice: r.dupOrderPrice ?? null,
        orderType: r.orderType ?? null, orderedShares: r.orderedShares ?? null, orderTime: r.orderTime ?? null,
      })
      ids.push(res.insertId)
    }
    return ids
  }

  const vrPendingRepo = {
    async listForRun(runId, status?) {
      return db.select().from(s.vrPendingFills)
        .where(status === undefined ? eq(s.vrPendingFills.runId, runId) : and(eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, status)))
        .orderBy(s.vrPendingFills.filledOn, s.vrPendingFills.id)
    },
    async get(runId, id) {
      const rows = await db.select().from(s.vrPendingFills).where(and(eq(s.vrPendingFills.id, id), eq(s.vrPendingFills.runId, runId)))
      return rows[0] ?? null
    },
    async insertMany(rows) {
      if (rows.length === 0) return []
      return db.transaction((tx) => insertRows(tx, rows))
    },
    async insertCapture(rows, shown, reads?: IntakeReads) {
      if (rows.length === 0 && shown.length === 0 && (reads === undefined || reads.others.length === 0)) return []
      return db.transaction(async (tx) => {
        const ids = await insertRows(tx, rows)
        const values = shown.map((r) => {
          if (r.pendingIndex === undefined) return shownValues(r)
          const id = Number.isInteger(r.pendingIndex) ? ids[r.pendingIndex] : undefined
          if (id === undefined) throw new Error(`insertCapture: pendingIndex ${r.pendingIndex} is outside the ${rows.length} rows`)
          return shownValues({ ...r, pendingId: id })
        })
        for (const v of values) if (v.fillId === null && v.pendingId === null) throw new Error('insertCapture: a shown record needs a fillId or a pendingId')
        if (values.length > 0) await tx.insert(s.vrCaptureShown).values(values)
        if (reads !== undefined) await getVisionRecordRepos(db).captureReadRepo.insertMany(tx, linkReads('vr', ids, reads))
        return ids
      })
    },
    async update(runId, id, p) {
      const [res] = await db.update(s.vrPendingFills)
        .set({
          side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn,
          ...(p.orderPrice === undefined ? {} : { orderPrice: p.orderPrice }), ...(p.dateRead === undefined ? {} : { dateRead: p.dateRead }),
          ...(p.dupPrice === undefined ? {} : {
            dupPrice: p.dupPrice, dupKind: p.dupKind ?? null, dupOn: p.dupOn ?? null, dupShares: p.dupShares ?? null, dupOrderPrice: p.dupOrderPrice ?? null,
          }),
        })
        .where(pendingWhere(runId, id))
      return res.affectedRows > 0
    },
    async confirm(runId, id, fill, record: DecisionRecord) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      checkDecision(runId, record.decision)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.vrPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return null
        const [ins] = await tx.insert(s.vrFills).values(fill)
        await writeRecord(tx, record)
        return ins.insertId
      })
    },
    async confirmReplacing({ runId, rowIds, deleteFillIds, fills, records }) {
      if (fills.some((f) => f.runId !== runId)) throw new Error(`confirmReplacing: a fill of another run than ${runId}`)
      if (!Array.isArray(records) || records.length !== rowIds.length) throw new Error(`confirmReplacing: ${records?.length ?? 'no'} records for ${rowIds.length} rows`)
      for (const r of records) checkDecision(runId, r.decision)
      return db.transaction(async (tx) => {
        for (const id of rowIds) {
          const [res] = await tx.update(s.vrPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
          if (res.affectedRows === 0) throw new VrPendingChangedError()
        }
        for (const id of deleteFillIds) {
          const [res] = await tx.delete(s.vrFills).where(and(eq(s.vrFills.id, id), eq(s.vrFills.runId, runId)))
          if (res.affectedRows === 0) throw new VrPendingChangedError()
        }
        const ids: number[] = []
        for (const f of fills) ids.push((await tx.insert(s.vrFills).values(f))[0].insertId)
        for (const r of records) await writeRecord(tx, r)
        return ids
      })
    },
    async writeDay({ runId, confirm, deleteFillIds, clear, stamp }) {
      if (confirm.some((c) => c.fill.runId !== runId)) throw new Error(`writeDay: a fill of another run than ${runId}`)
      for (const r of [...confirm, ...clear]) checkDecision(runId, r.record.decision)
      return db.transaction(async (tx) => {
        for (const { rowId } of [...confirm, ...clear]) {
          const [res] = await tx.update(s.vrPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, rowId))
          if (res.affectedRows === 0) throw new VrPendingChangedError()
        }
        for (const id of deleteFillIds) {
          const [res] = await tx.delete(s.vrFills).where(and(eq(s.vrFills.id, id), eq(s.vrFills.runId, runId)))
          if (res.affectedRows === 0) throw new VrPendingChangedError()
        }
        const ids: number[] = []
        for (const c of confirm) ids.push((await tx.insert(s.vrFills).values(c.fill))[0].insertId)
        for (const { fillId, ...identity } of stamp) {
          const [res] = await tx.update(s.vrFills).set(identity).where(and(eq(s.vrFills.id, fillId), eq(s.vrFills.runId, runId)))
          if (res.affectedRows === 0) throw new VrPendingChangedError()
        }
        for (const r of [...confirm, ...clear]) await writeRecord(tx, r.record)
        return ids
      })
    },
    async reject(runId, id, record: DecisionRecord) {
      checkDecision(runId, record.decision)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.vrPendingFills).set({ status: 'rejected' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return false
        await writeRecord(tx, record)
        return true
      })
    },
    async bringBack(row, readId) {
      return db.transaction(async (tx) => {
        const [id] = await insertRows(tx, [row])
        await getVisionRecordRepos(db).captureReadRepo.update(tx, readId, { disposition: 'row', pendingStrategy: 'vr', pendingId: id! })
        return id!
      })
    },
    async restore(runId, id) {
      const [res] = await db.update(s.vrPendingFills).set({ status: 'pending' })
        .where(and(eq(s.vrPendingFills.id, id), eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'rejected')))
      return res.affectedRows > 0
    },
    async listRejected(runId, sinceDate) {
      const where = and(eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'rejected'), ...(sinceDate === null ? [] : [or(gte(s.vrPendingFills.filledOn, sinceDate), gte(s.vrPendingFills.createdAt, `${sinceDate} 00:00:00`))]))
      return db.select().from(s.vrPendingFills).where(where).orderBy(desc(s.vrPendingFills.filledOn), desc(s.vrPendingFills.id)).limit(VR_REJECTED_LIMIT)
    },
    async countPending(runId) {
      const [r] = await db.select({ n: count() }).from(s.vrPendingFills)
        .where(and(eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'pending')))
      return r?.n ?? 0
    },
    async hasPendingForCapture(captureId) { return hasPendingWithStatus(captureId, 'pending') },
    async hasAnyForCapture(captureId) { return hasPendingWithStatus(captureId) },
  } satisfies VrPendingRepo

  return { vrPendingRepo }
}
