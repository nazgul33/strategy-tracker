import { eq, inArray } from 'drizzle-orm'
import * as s from './schema'
import type { Db } from './db-type'
import type { IbVisionReviewRepo } from '../domain/ib/repo-types'

export function getIbVisionReviewRepo(db: Db): IbVisionReviewRepo {
  return {
    async listForCaptures(captureIds) {
      if (captureIds.length === 0) return []
      return db.select().from(s.ibVisionReviews).where(inArray(s.ibVisionReviews.captureId, captureIds)).orderBy(s.ibVisionReviews.id)
    },
    async deleteFor(captureId) {
      await db.delete(s.ibVisionReviews).where(eq(s.ibVisionReviews.captureId, captureId))
    },
    async discard(captureId) {
      return db.transaction(async (tx) => {
        const kept = await tx.select({ keep: s.captureImages.keep }).from(s.captureImages)
          .where(eq(s.captureImages.captureId, captureId)).limit(1).for('update')
        if (kept[0]?.keep !== true) return false
        const [res] = await tx.delete(s.ibVisionReviews).where(eq(s.ibVisionReviews.captureId, captureId))
        if (res.affectedRows === 0) return false
        await tx.delete(s.captureImages).where(eq(s.captureImages.captureId, captureId))
        return true
      })
    },
  }
}
