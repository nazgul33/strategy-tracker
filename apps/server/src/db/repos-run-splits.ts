import { and, asc, eq, getTableColumns, sql } from 'drizzle-orm'
import { DomainError } from '@st/core'
import * as s from './schema'
import type { Db } from './db-type'
import { isDuplicateKey } from './repos-bars'
import type { RunSplitRepo } from '../domain/repo-types'

const a = s.runSplitAnswers
const k = s.runSplitAsks

export function getRunSplitRepos(db: Db) {
  // an instant is read as epoch milliseconds by the database, so that the connection's time zone does not matter
  const query = () => db.select({ ...getTableColumns(a), createdAtMs: sql<string | number>`unix_timestamp(${a.createdAt}) * 1000` }).from(a)

  const runSplitRepo = {
    async listForRun(runId) {
      const rows = await query().where(eq(a.runId, runId)).orderBy(asc(a.effectiveOn), asc(a.id))
      return rows.map((r) => ({ ...r, createdAtMs: Number(r.createdAtMs) }))
    },
    async insert(row) {
      try {
        const [res] = await db.insert(a).values(row)
        return res.insertId
      } catch (e) {
        if (isDuplicateKey(e)) throw new DomainError('split-answered', `run ${row.runId} already answered the split of ${row.effectiveOn}`)
        throw e
      }
    },
    async remove(runId, id) {
      const [res] = await db.delete(a).where(and(eq(a.runId, runId), eq(a.id, id)))
      return res.affectedRows > 0
    },
    async asked(runId, effectiveOn) {
      const rows = await db.select({ runId: k.runId }).from(k).where(and(eq(k.runId, runId), eq(k.effectiveOn, effectiveOn)))
      return rows.length > 0
    },
    async markAsked(runId, effectiveOn) {
      await db.insert(k).values({ runId, effectiveOn }).onDuplicateKeyUpdate({ set: { runId: sql`${k.runId}` } })
    },
  } satisfies RunSplitRepo

  return { runSplitRepo }
}
