import { and, desc, eq, exists, inArray, isNotNull, notExists, sql } from 'drizzle-orm'
import type { AnyMySqlColumn } from 'drizzle-orm/mysql-core'
import type { ISODate } from '@st/core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { PendingStrategy } from '../domain/vision-records-types'

export type CaptureImageInsert = { captureId: number; mime: string; bytes: Buffer; byteLen: number }
/** A kept image for the review page: the call that read it (its model and prompt version), whether bands were applied and whether it is marked as a sample. */
export type CaptureImageListing = { captureId: number; mime: string; byteLen: number; createdAt: string; model: string; promptVersion: string; masked: boolean; sampleMarked: boolean }

/** The three "a waiting row points to this capture" subqueries (MR, VR, IB), for `exists` or `notExists`: `sweepOrphans` over a column, `discard` over an id. */
function waitingRowQueries(tx: DbOrTx, captureId: AnyMySqlColumn | number) {
  return [
    tx.select({ one: sql`1` }).from(s.mrPendingFills).where(and(eq(s.mrPendingFills.captureId, captureId), eq(s.mrPendingFills.status, 'pending'))),
    tx.select({ one: sql`1` }).from(s.vrPendingFills).where(and(eq(s.vrPendingFills.captureId, captureId), eq(s.vrPendingFills.status, 'pending'))),
    tx.select({ one: sql`1` }).from(s.ibPendingFills).where(and(eq(s.ibPendingFills.captureId, captureId), eq(s.ibPendingFills.status, 'pending'))),
  ] as const
}

export function getVisionRepos(db: DbOrTx) {
  const captureImageRepo = {
    // INSERT IGNORE rather than a no-op ON DUPLICATE KEY UPDATE: mysql2 connects
    // with CLIENT_FOUND_ROWS, so a no-op update still reports affectedRows = 1
    // and could not be told apart from a real insert. First bytes win.
    async insertIgnore(row: CaptureImageInsert): Promise<boolean> {
      const [res] = await db.insert(s.captureImages).ignore().values(row)
      return res.affectedRows === 1
    },
    // The only method that reads the blob.
    async getBytes(captureId: number): Promise<{ mime: string; bytes: Buffer } | null> {
      const rows = await db.select({ mime: s.captureImages.mime, bytes: s.captureImages.bytes }).from(s.captureImages)
        .where(eq(s.captureImages.captureId, captureId)).limit(1)
      return rows[0] ?? null
    },
    // Presence check for listings: selects the key only, never the blob.
    async existingIds(captureIds: number[]): Promise<Set<number>> {
      if (!captureIds.length) return new Set()
      const rows = await db.select({ captureId: s.captureImages.captureId }).from(s.captureImages)
        .where(inArray(s.captureImages.captureId, captureIds))
      return new Set<number>(rows.map((r) => r.captureId))
    },
    // Which of the captures hold a kept image: the key only, never the blob.
    async keptIds(captureIds: number[]): Promise<Set<number>> {
      if (!captureIds.length) return new Set()
      const rows = await db.select({ captureId: s.captureImages.captureId }).from(s.captureImages)
        .where(and(inArray(s.captureImages.captureId, captureIds), eq(s.captureImages.keep, true)))
      return new Set<number>(rows.map((r) => r.captureId))
    },
    async isKept(captureId: number): Promise<boolean> {
      const rows = await db.select({ keep: s.captureImages.keep }).from(s.captureImages)
        .where(eq(s.captureImages.captureId, captureId)).limit(1)
      return rows[0]?.keep === true
    },
    async setKeep(captureId: number): Promise<void> {
      await db.update(s.captureImages).set({ keep: true }).where(eq(s.captureImages.captureId, captureId))
    },
    async deleteFor(captureId: number): Promise<void> {
      await db.delete(s.captureImages).where(eq(s.captureImages.captureId, captureId))
    },
    // Only the image goes: calls, reads and decisions stay. A kept image is deleted by the owner's own press; a sample marked one is refused,
    // and so is one a waiting row of any strategy still points to (`waitingRowQueries`, the rule `sweepOrphans` applies).
    async discard(captureId: number): Promise<'deleted' | 'not-found' | 'sample-marked' | 'rows-waiting'> {
      return db.transaction(async (tx) => {
        const kept = await tx.select({ keep: s.captureImages.keep }).from(s.captureImages)
          .where(eq(s.captureImages.captureId, captureId)).limit(1).for('update')
        if (kept[0]?.keep !== true) return 'not-found'
        const [capture] = await tx.select({ marked: s.captures.sampleMarkedAt }).from(s.captures).where(eq(s.captures.id, captureId)).limit(1)
        if (capture?.marked != null) return 'sample-marked'
        for (const q of waitingRowQueries(tx, captureId)) if ((await q.limit(1)).length > 0) return 'rows-waiting'
        await tx.delete(s.captureImages).where(eq(s.captureImages.captureId, captureId))
        return 'deleted'
      })
    },
    async isSample(captureId: number): Promise<boolean> {
      const rows = await db.select({ marked: s.captures.sampleMarkedAt }).from(s.captures).where(eq(s.captures.id, captureId)).limit(1)
      return rows[0]?.marked != null
    },
    // Boot-time janitor for bytes stranded by a swallowed failure: the image rule over every image (no waiting row of any strategy, no set-aside
    // read still listed on `today`, not kept, not a marked sample). Only images go; calls, reads and decisions are never deleted.
    // Run it only while nothing else is writing: a pass between a decision's flip and its keep flag would delete an image the decision keeps.
    // (The flip, the record and the keep flag of a decision are one transaction, so a pass sees all of it or none.)
    async sweepOrphans(today: ISODate): Promise<number[]> {
      return db.transaction(async (tx) => {
        const waitingFor = (captureId: AnyMySqlColumn) => waitingRowQueries(tx, captureId).map((q) => notExists(q))
        const sampleFor = (captureId: AnyMySqlColumn) => tx.select({ one: sql`1` }).from(s.captures)
          .where(and(eq(s.captures.id, captureId), isNotNull(s.captures.sampleMarkedAt)))
        // `listSetAside`'s rule: a set-aside read of the capture's newest call whose day has not passed.
        const listedFor = (captureId: AnyMySqlColumn) => sql`exists (select 1 from capture_reads r where r.capture_id = ${captureId} and r.disposition = 'set-aside' and r.set_aside_until >= ${today} and r.vision_call_id = (select max(m.vision_call_id) from capture_reads m where m.capture_id = r.capture_id))`
        const unkept = await tx.select({ captureId: s.captureImages.captureId }).from(s.captureImages)
          .where(and(
            eq(s.captureImages.keep, false), ...waitingFor(s.captureImages.captureId),
            notExists(sampleFor(s.captureImages.captureId)), sql`not ${listedFor(s.captureImages.captureId)}`,
          ))
          .for('update')
        const imageIds: number[] = unkept.map((r) => r.captureId)
        if (imageIds.length) await tx.delete(s.captureImages).where(inArray(s.captureImages.captureId, imageIds))
        return imageIds.sort((a, b) => a - b)
      })
    },
    // The kept captures of a strategy's Vision review page: images flagged kept whose capture was read by a call of that strategy and that have a
    // decision. The filter is in SQL, so the limit counts that strategy's captures only.
    async listKept(strategy: PendingStrategy, limit: number): Promise<CaptureImageListing[]> {
      return db.select({
        captureId: s.captureImages.captureId, mime: s.captureImages.mime,
        byteLen: s.captureImages.byteLen, createdAt: s.captureImages.createdAt,
        model: s.visionCalls.model, promptVersion: s.visionCalls.promptVersion, masked: s.captures.masked, sampleMarked: sql<boolean>`${s.captures.sampleMarkedAt} IS NOT NULL`.mapWith(Boolean),
      }).from(s.captureImages)
        .innerJoin(s.captures, eq(s.captures.id, s.captureImages.captureId))
        .innerJoin(s.visionCalls, and(eq(s.visionCalls.id, s.captures.visionCallId), eq(s.visionCalls.strategy, strategy)))
        .where(and(eq(s.captureImages.keep, true), exists(db.select({ one: sql`1` }).from(s.visionReviews).where(eq(s.visionReviews.captureId, s.captureImages.captureId)))))
        .orderBy(desc(s.captureImages.createdAt), desc(s.captureImages.captureId)).limit(limit)
    },
  }

  return { captureImageRepo }
}
