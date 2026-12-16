import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { MarkedCapture, VisionSampleRepo } from '../domain/vision-samples'

/** The repository of test samples: marking a kept screenshot (and the reads whose values are expected), unmarking it, listing the marked ones and replacing a stored image with its masked bytes. */
export function getVisionSampleRepos(db: DbOrTx) {
  const visionSampleRepo: VisionSampleRepo = {
    async imageOf(captureId) {
      const rows = await db.select({ visionCallId: s.captures.visionCallId, marked: s.captures.sampleMarkedAt }).from(s.captureImages)
        .innerJoin(s.captures, eq(s.captures.id, s.captureImages.captureId)).where(eq(s.captureImages.captureId, captureId)).limit(1)
      return rows[0] === undefined ? null : { visionCallId: rows[0].visionCallId, marked: rows[0].marked !== null }
    },
    async mark(captureId, candidates, chosen) {
      await db.transaction(async (tx) => {
        await tx.update(s.captureImages).set({ keep: true }).where(eq(s.captureImages.captureId, captureId))
        await tx.update(s.captures).set({ sampleMarkedAt: sql`CURRENT_TIMESTAMP` }).where(eq(s.captures.id, captureId))
        if (candidates.length > 0) await tx.update(s.captureReads).set({ sampleExpected: false }).where(inArray(s.captureReads.id, candidates))
        if (chosen.length > 0) await tx.update(s.captureReads).set({ sampleExpected: true }).where(inArray(s.captureReads.id, chosen))
      })
    },
    async unmark(captureId) {
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ marked: s.captures.sampleMarkedAt, callId: s.captures.visionCallId }).from(s.captures).where(eq(s.captures.id, captureId)).limit(1).for('update')
        if (row === undefined || row.marked === null) return false
        await tx.update(s.captures).set({ sampleMarkedAt: null }).where(eq(s.captures.id, captureId))
        if (row.callId === null) {
          await tx.update(s.captureReads).set({ sampleExpected: false }).where(eq(s.captureReads.captureId, captureId))
          return true
        }
        // The reads of a call are shared by the captures cut from one screenshot: they lose the flag with the last mark.
        const others = await tx.select({ id: s.captures.id }).from(s.captures)
          .where(and(eq(s.captures.visionCallId, row.callId), ne(s.captures.id, captureId), isNotNull(s.captures.sampleMarkedAt))).limit(1)
        if (others.length === 0) await tx.update(s.captureReads).set({ sampleExpected: false }).where(eq(s.captureReads.visionCallId, row.callId))
        return true
      })
    },
    async listMarked(): Promise<MarkedCapture[]> {
      const rows = await db.select({
        captureId: s.captures.id, mime: s.captureImages.mime, byteLen: s.captureImages.byteLen, masked: s.captures.masked, markedAt: s.captures.sampleMarkedAt,
        visionCallId: s.captures.visionCallId, calledAt: s.visionCalls.calledAt,
      }).from(s.captures)
        .innerJoin(s.captureImages, eq(s.captureImages.captureId, s.captures.id))
        .leftJoin(s.visionCalls, eq(s.visionCalls.id, s.captures.visionCallId))
        .where(isNotNull(s.captures.sampleMarkedAt)).orderBy(asc(s.captures.id))
      return rows.map((r) => ({ ...r, markedAt: r.markedAt! }))
    },
    async maskImage(captureId, mask) {
      return db.transaction(async (tx) => {
        const [image] = await tx.select({ mime: s.captureImages.mime, bytes: s.captureImages.bytes }).from(s.captureImages)
          .where(eq(s.captureImages.captureId, captureId)).limit(1).for('update')
        if (image === undefined) return { error: 'not-found' as const }
        const out = await mask(image)
        if ('error' in out) return out
        // The copies of one screenshot (MR keeps one capture per run) hold the same private pixels: they get the same masked picture.
        const [capture] = await tx.select({ callId: s.captures.visionCallId }).from(s.captures).where(eq(s.captures.id, captureId)).limit(1)
        const copies = capture?.callId == null ? [] : (await tx.select({ captureId: s.captureImages.captureId, mime: s.captureImages.mime, bytes: s.captureImages.bytes }).from(s.captureImages)
          .innerJoin(s.captures, eq(s.captures.id, s.captureImages.captureId))
          .where(and(eq(s.captures.visionCallId, capture.callId), ne(s.captureImages.captureId, captureId))).for('update'))
          .filter((c) => c.mime === image.mime && c.bytes.equals(image.bytes))
        const ids = [captureId, ...copies.map((c) => c.captureId)]
        await tx.update(s.captureImages).set({ bytes: Buffer.from(out.bytes), byteLen: out.bytes.length }).where(inArray(s.captureImages.captureId, ids))
        await tx.update(s.captures).set({ masked: true }).where(inArray(s.captures.id, ids))
        return { ok: true as const }
      })
    },
  }
  return { visionSampleRepo }
}
