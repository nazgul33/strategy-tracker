import { eq, and, asc, gte, inArray, isNull, isNotNull, lt, ne, or, sql } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { CaptureChoiceRepo, CaptureChoiceRow } from '../domain/capture-choice'

const toRow = (r: typeof s.captureChoices.$inferSelect): CaptureChoiceRow => ({
  id: r.id, chatId: r.chatId, messageId: r.messageId, pinnedRunId: r.pinnedRunId,
  image: { base64: r.imageBase64, mime: r.imageMime },
  receivedOn: r.readOn, createdAt: r.createdAt, askedAt: r.askedAt, answer: r.answer, masked: r.masked, imageHash: r.imageHash,
})

// The session is UTC, so FROM_UNIXTIME gives the UTC text the TIMESTAMP column it is compared with holds.
const at = (cutoff: Date) => sql`FROM_UNIXTIME(${Math.floor(cutoff.getTime() / 1000)})`

export function getCaptureChoiceRepos(db: DbOrTx) {
  const captureChoiceRepo = {
    async park(c) {
      const [res] = await db.insert(s.captureChoices).values({
        chatId: c.chatId, messageId: c.messageId, pinnedRunId: c.pinnedRunId,
        imageBase64: c.image.base64, imageMime: c.image.mime, readOn: c.receivedOn, masked: c.masked ?? null, imageHash: c.imageHash ?? null,
      })
      return res.insertId
    },
    async get(id) {
      const rows = await db.select().from(s.captureChoices).where(eq(s.captureChoices.id, id)).limit(1)
      return rows[0] ? toRow(rows[0]) : null
    },
    // Not the image: the front is read on every photo and every answer, and the image can be megabytes.
    async front(chatId, cutoff) {
      const rows = await db.select({
        id: s.captureChoices.id, messageId: s.captureChoices.messageId,
        pinnedRunId: s.captureChoices.pinnedRunId, askedAt: s.captureChoices.askedAt,
      }).from(s.captureChoices)
        .where(and(eq(s.captureChoices.chatId, chatId), isNull(s.captureChoices.answer), gte(s.captureChoices.createdAt, at(cutoff))))
        .orderBy(asc(s.captureChoices.id)).limit(1)
      return rows[0] ?? null
    },
    async markAsked(id) {
      await db.update(s.captureChoices).set({ askedAt: sql`now()` }).where(eq(s.captureChoices.id, id))
    },
    // The guard sits in the WHERE clause, so two presses racing on one question cannot both match.
    // The screenshot stays until `finish`, so a crash between the claim and the take-in loses nothing: only Cancel
    // has no take-in to wait for and empties it in the same UPDATE.
    // The 24-hour rule is in the same WHERE: a row the sweep has not deleted yet is not claimed once it is old.
    async answer(id, answer, cutoff) {
      const [res] = await db.update(s.captureChoices)
        .set(answer === 'cancel' ? { answer, answeredAt: sql`now()`, imageBase64: '' } : { answer, answeredAt: sql`now()` })
        .where(and(eq(s.captureChoices.id, id), isNull(s.captureChoices.answer), gte(s.captureChoices.createdAt, at(cutoff))))
      return res.affectedRows === 1
    },
    async finish(id) {
      await db.update(s.captureChoices).set({ imageBase64: '' }).where(eq(s.captureChoices.id, id))
    },
    // The old rows are locked before they are counted, so an answer racing the sweep either lands first (and the
    // row is not counted) or waits until the row is gone: what is reported is what was deleted unanswered.
    async deleteOlderThan(cutoff) {
      const old = lt(s.captureChoices.createdAt, at(cutoff))
      return db.transaction(async (tx) => {
        const rows = await tx.select({ chatId: s.captureChoices.chatId, answer: s.captureChoices.answer }).from(s.captureChoices)
          .where(old).for('update')
        await tx.delete(s.captureChoices).where(old)
        const unanswered = new Map<string, number>()
        for (const r of rows) if (r.answer === null) unanswered.set(r.chatId, (unanswered.get(r.chatId) ?? 0) + 1)
        return [...unanswered].map(([chatId, n]) => ({ chatId, unanswered: n }))
      })
    },
    async listOpen(cutoff) {
      const rows = await db.select({ pinnedRunId: s.captureChoices.pinnedRunId, answer: s.captureChoices.answer }).from(s.captureChoices)
        .where(and(or(isNull(s.captureChoices.answer), ne(s.captureChoices.imageBase64, '')), gte(s.captureChoices.createdAt, at(cutoff))))
      return rows.map((r) => ({ pinnedRunId: r.pinnedRunId, claimed: r.answer !== null }))
    },
    // A plain scan runs first and the locking transaction opens only when some candidate is not live. The rows are locked before they are reset, so a take-in finishing now either lands first (and the row is left
    // alone) or waits until the reset is done.
    async requeueUnfinished(live?: (id: number) => boolean) {
      const unfinished = and(isNotNull(s.captureChoices.answer), ne(s.captureChoices.imageBase64, ''))
      const candidates = await db.select({ id: s.captureChoices.id }).from(s.captureChoices).where(unfinished)
      if (!candidates.some((r) => !live || !live(r.id))) return []
      return db.transaction(async (tx) => {
        const locked = await tx.select({ id: s.captureChoices.id, chatId: s.captureChoices.chatId }).from(s.captureChoices)
          .where(unfinished).for('update')
        const rows = live ? locked.filter((r) => !live(r.id)) : locked
        if (rows.length === 0) return []
        await tx.update(s.captureChoices).set({ answer: null, answeredAt: null, askedAt: null }).where(inArray(s.captureChoices.id, rows.map((r) => r.id)))
        const counts = new Map<string, number>()
        for (const r of rows) counts.set(r.chatId, (counts.get(r.chatId) ?? 0) + 1)
        return [...counts].map(([chatId, count]) => ({ chatId, count }))
      })
    },
  } satisfies CaptureChoiceRepo
  return { captureChoiceRepo }
}
