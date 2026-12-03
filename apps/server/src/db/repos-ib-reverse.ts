import { eq } from 'drizzle-orm'
import * as s from './schema'
import type { Db } from './db-type'
import type { IbReverseChangeRepo } from '../domain/ib/repo-types'

export function getIbReverseRepo(db: Db): IbReverseChangeRepo {
  return {
    async listForRun(runId) {
      return db.select().from(s.ibReverseChanges).where(eq(s.ibReverseChanges.runId, runId))
        .orderBy(s.ibReverseChanges.cycleId, s.ibReverseChanges.effectiveOn, s.ibReverseChanges.id)
    },
  }
}
