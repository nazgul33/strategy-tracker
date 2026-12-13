import { eq, and, count, inArray, sql } from 'drizzle-orm'
import * as s from './schema'
import type { Db } from './db-type'
import type { IbPendingRepo, IbPendingStatus, NewIbVisionReview } from '../domain/ib/repo-types'
import { linkReads } from '../domain/capture-reads'
import { getVisionRecordRepos } from './repos-vision-records'
import { writeClosing } from './repos-ib-settle'

/** A row that was not waiting inside a transaction: the transaction rolls back and the repo answers null. */
class NotWaiting extends Error {}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** A record belongs to the row it freezes: anything else is a caller's bug, refused before anything is written. */
function checkReview(runId: number, id: number, review: NewIbVisionReview) {
  if (review.runId !== runId || review.pendingFillId !== id) {
    throw new Error(`review of run ${review.runId} row ${review.pendingFillId} given for run ${runId} row ${id}`)
  }
}

/**
 * The frozen record of a decision and, when asked, the keep flag of its screenshot: inside the decision's transaction, after the flip matched.
 * The screenshot's row is locked first, as `ibVisionReviewRepo.discard` locks it first, so a decision racing a discard of the same screenshot
 * waits for it. When the row is gone (a discard committed first, or it was never stored) there is no picture to record: neither the record nor the keep is written, and
 * the decision itself (the flip, the fill, the closing) stands.
 */
async function freeze(tx: Tx, review: NewIbVisionReview, keep: boolean) {
  const [image] = await tx.select({ keep: s.captureImages.keep }).from(s.captureImages).where(eq(s.captureImages.captureId, review.captureId)).limit(1).for('update')
  if (image === undefined) return
  await tx.insert(s.ibVisionReviews).values(review)
  if (keep) await tx.update(s.captureImages).set({ keep: true }).where(eq(s.captureImages.captureId, review.captureId))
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
    async confirm(runId, id, fill, { review, keep, closing }) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      checkReview(runId, id, review)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.ibPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return null
        const [ins] = await tx.insert(s.ibFills).values(fill)
        await freeze(tx, review, keep)
        if (closing !== undefined) await writeClosing(tx, runId, closing)
        return ins.insertId
      })
    },
    async confirmMany(runId, items, closing) {
      const foreign = items.find((i) => i.fill.runId !== runId)
      if (foreign !== undefined) throw new Error(`confirmMany: fill.runId ${foreign.fill.runId} differs from runId ${runId}`)
      for (const i of items) checkReview(runId, i.id, i.review)
      if (items.length === 0) return []
      try {
        return await db.transaction(async (tx) => {
          // Every screenshot of the batch is locked once, in ascending capture id, so two presses on other runs that share screenshots
          // cannot wait for each other in opposite orders; `freeze` then finds its row already locked by this transaction.
          const captureIds = [...new Set(items.map((i) => i.review.captureId))]
          await tx.select({ captureId: s.captureImages.captureId }).from(s.captureImages)
            .where(inArray(s.captureImages.captureId, captureIds)).orderBy(s.captureImages.captureId).for('update')
          const ids: number[] = []
          for (const { id, fill, review } of items) {
            const [res] = await tx.update(s.ibPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
            if (res.affectedRows === 0) throw new NotWaiting()
            const [ins] = await tx.insert(s.ibFills).values(fill)
            await freeze(tx, review, false)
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
    async reject(runId, id, { review, keep }) {
      checkReview(runId, id, review)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.ibPendingFills).set({ status: 'rejected' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return false
        await freeze(tx, review, keep)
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
