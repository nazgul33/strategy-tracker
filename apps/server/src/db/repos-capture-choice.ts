import { eq, and, asc, gte, isNull, lt, sql } from 'drizzle-orm'
import * as s from './schema'
import type { Db } from './db-type'
import type { CaptureChoiceRepo, CaptureChoiceRow } from '../domain/capture-choice'

const toRow = (r: typeof s.captureChoices.$inferSelect): CaptureChoiceRow => ({
  id: r.id, chatId: r.chatId, messageId: r.messageId, pinnedRunId: r.pinnedRunId,
  image: { base64: r.imageBase64, mime: r.imageMime },
  receivedOn: r.readOn, createdAt: r.createdAt, askedAt: r.askedAt, answer: r.answer,
})

// FROM_UNIXTIME is in the session zone, like the TIMESTAMP column it is compared with.
const at = (cutoff: Date) => sql`FROM_UNIXTIME(${Math.floor(cutoff.getTime() / 1000)})`

export function getCaptureChoiceRepos(db: Db) {
  const captureChoiceRepo = {
    async park(c) {
      const [res] = await db.insert(s.captureChoices).values({
        chatId: c.chatId, messageId: c.messageId, pinnedRunId: c.pinnedRunId,
        imageBase64: c.image.base64, imageMime: c.image.mime, readOn: c.receivedOn,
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
    // The screenshot goes in the same UPDATE: an answered question has no use for it.
    async answer(id, answer) {
      const [res] = await db.update(s.captureChoices).set({ answer, answeredAt: sql`now()`, imageBase64: '' })
        .where(and(eq(s.captureChoices.id, id), isNull(s.captureChoices.answer)))
      return res.affectedRows === 1
    },
    async deleteOlderThan(cutoff) {
      const old = lt(s.captureChoices.createdAt, at(cutoff))
      const counts = await db.select({ chatId: s.captureChoices.chatId, n: sql<number>`count(*)` }).from(s.captureChoices)
        .where(and(old, isNull(s.captureChoices.answer))).groupBy(s.captureChoices.chatId)
      await db.delete(s.captureChoices).where(old)
      return counts.map((c) => ({ chatId: c.chatId, unanswered: Number(c.n) }))
    },
    async countOpen(cutoff) {
      const [row] = await db.select({ n: sql<number>`count(*)` }).from(s.captureChoices)
        .where(and(isNull(s.captureChoices.answer), gte(s.captureChoices.createdAt, at(cutoff))))
      return Number(row?.n ?? 0)
    },
  } satisfies CaptureChoiceRepo
  return { captureChoiceRepo }
}
