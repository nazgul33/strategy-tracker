import { eq, and, gte } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { NewVrShown, VrCaptureShownRepo } from '../domain/vr/repo-types'

export const shownValues = (r: NewVrShown) => ({
  captureId: r.captureId, runId: r.runId, filledOn: r.filledOn, side: r.side,
  fillId: r.fillId ?? null, pendingId: r.pendingId ?? null, updates: r.updates ?? false,
})

export function getVrShownRepos(db: DbOrTx) {
  const vrCaptureShownRepo = {
    async insertMany(rows) {
      if (rows.length === 0) return
      await db.insert(s.vrCaptureShown).values(rows.map(shownValues))
    },
    async listForRun(runId, from?) {
      const where = from === undefined ? eq(s.vrCaptureShown.runId, runId) : and(eq(s.vrCaptureShown.runId, runId), gte(s.vrCaptureShown.filledOn, from))
      const rows = await db.select().from(s.vrCaptureShown).where(where).orderBy(s.vrCaptureShown.filledOn, s.vrCaptureShown.id)
      return rows.map((r) => ({ captureId: r.captureId, runId: r.runId, filledOn: r.filledOn, side: r.side, fillId: r.fillId, pendingId: r.pendingId, updates: r.updates }))
    },
  } satisfies VrCaptureShownRepo

  return { vrCaptureShownRepo }
}
