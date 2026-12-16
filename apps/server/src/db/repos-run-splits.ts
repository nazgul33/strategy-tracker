import { and, asc, eq, getTableColumns, sql } from 'drizzle-orm'
import { DomainError } from '@st/core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { isDuplicateKey } from './duplicate-key'
import type { NewRunSplitAnswer, RunSplitRepo } from '../domain/repo-types'
import { saveStateWith } from './repos-mr-runs'

const a = s.runSplitAnswers
const k = s.runSplitAsks

async function refuseDuplicate(row: NewRunSplitAnswer, write: () => Promise<number>): Promise<number> {
  try {
    return await write()
  } catch (e) {
    if (isDuplicateKey(e)) throw new DomainError('split-answered', `run ${row.runId} already answered the split of ${row.effectiveOn}`)
    throw e
  }
}

export function getRunSplitRepos(db: DbOrTx) {
  // an instant is read as epoch milliseconds by the database, so that the connection's time zone does not matter
  const query = () => db.select({ ...getTableColumns(a), createdAtMs: sql<string | number>`unix_timestamp(${a.createdAt}) * 1000` }).from(a)

  const runSplitRepo = {
    async listForRun(runId) {
      const rows = await query().where(eq(a.runId, runId)).orderBy(asc(a.effectiveOn), asc(a.id))
      return rows.map((r) => ({ ...r, createdAtMs: Number(r.createdAtMs) }))
    },
    async insert(row) {
      return refuseDuplicate(row, async () => (await db.insert(a).values(row))[0].insertId)
    },
    async insertWithState(row, state, ledger) {
      return refuseDuplicate(row, () => db.transaction(async (tx) => {
        const id = (await tx.insert(a).values(row))[0].insertId
        const entry = ledger(id)
        if (entry !== null) await tx.insert(s.mrLedger).values(entry)
        await saveStateWith(tx, row.runId, state)
        return id
      }))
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
