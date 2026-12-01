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
  }
}
