import { eq, and, lt, sql } from 'drizzle-orm'
import * as s from './schema'
import type { Db } from './db-type'
import type { VrDayNoticeRepo, VrIdempotencyRepo } from '../domain/vr/repo-types'

// A plain stamp from the driver is UTC text.
const utcDate = (stamp: string) => new Date(stamp.replace(' ', 'T') + 'Z')

export function getVrNoticeRepos(db: Db) {
  // The no-op update keeps the row that is there, as an IB day notice does.
  const vrDayNoticeRepo = {
    async has(runId, day, kind) {
      const rows = await db.select({ runId: s.vrDayNotices.runId }).from(s.vrDayNotices)
        .where(and(eq(s.vrDayNotices.runId, runId), eq(s.vrDayNotices.day, day), eq(s.vrDayNotices.kind, kind))).limit(1)
      return rows.length > 0
    },
    async put(runId, day, kind) {
      await db.insert(s.vrDayNotices).values({ runId, day, kind }).onDuplicateKeyUpdate({ set: { runId: sql`${s.vrDayNotices.runId}` } })
    },
    async drop(runId, day, kind) {
      await db.delete(s.vrDayNotices)
        .where(and(eq(s.vrDayNotices.runId, runId), eq(s.vrDayNotices.day, day), eq(s.vrDayNotices.kind, kind)))
    },
  } satisfies VrDayNoticeRepo

  const vrIdempotencyRepo = {
    async get(runId, key) {
      const rows = await db.select().from(s.vrIdempotencyKeys)
        .where(and(eq(s.vrIdempotencyKeys.runId, runId), eq(s.vrIdempotencyKeys.idemKey, key))).limit(1)
      const r = rows[0]
      return r ? { route: r.route, bodyHash: r.bodyHash, entityId: r.entityId, createdAt: utcDate(r.createdAt) } : null
    },
    async sweep(olderThan) {
      // Stored stamps are whole seconds: before a cutoff with a fraction is before its next whole second.
      const secs = Math.ceil(olderThan.getTime() / 1000)
      const [res] = await db.delete(s.vrIdempotencyKeys).where(lt(s.vrIdempotencyKeys.createdAt, sql`FROM_UNIXTIME(${secs})`))
      return res.affectedRows
    },
  } satisfies VrIdempotencyRepo

  return { vrDayNoticeRepo, vrIdempotencyRepo }
}
