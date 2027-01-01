import { and, asc, eq, getTableColumns, sql } from 'drizzle-orm'
import { DomainError, type RunState } from '@st/core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { isDuplicateKey } from './duplicate-key'
import type { AnswerWrites, NewLedgerEntry, NewRunSplitAnswer, RunRestore, RunSplitRepo, SplitEventWrite } from '../domain/repo-types'
import { saveStateWith } from './repos-mr-runs'
import { closeEventWith, writeEventWith } from './repos-split-events'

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

/** The answer's row and what is written with it; call inside a transaction. */
async function writeAnswer(tx: DbOrTx, row: NewRunSplitAnswer, also?: AnswerWrites): Promise<number> {
  if (also?.replaces !== undefined) await tx.delete(a).where(and(eq(a.runId, row.runId), eq(a.id, also.replaces)))
  const id = (await tx.insert(a).values(row))[0].insertId
  if (also?.closes !== undefined) await closeEventWith(tx, row.runId, also.closes.effectiveOn, also.closes)
  return id
}

export function getRunSplitRepos(db: DbOrTx) {
  // an instant is read as epoch milliseconds by the database, so that the connection's time zone does not matter
  const query = () => db.select({ ...getTableColumns(a), createdAtMs: sql<string | number>`unix_timestamp(${a.createdAt}) * 1000` }).from(a)

  const runSplitRepo = {
    async listForRun(runId) {
      const rows = await query().where(eq(a.runId, runId)).orderBy(asc(a.effectiveOn), asc(a.id))
      return rows.map((r) => ({ ...r, createdAtMs: Number(r.createdAtMs) }))
    },
    async insert(row: NewRunSplitAnswer, also?: AnswerWrites) {
      return refuseDuplicate(row, () => db.transaction((tx) => writeAnswer(tx, row, also)))
    },
    async insertWithState(row: NewRunSplitAnswer, state: RunState, ledger: (answerId: number) => NewLedgerEntry | null, also?: AnswerWrites) {
      return refuseDuplicate(row, () => db.transaction(async (tx) => {
        const id = await writeAnswer(tx, row, also)
        const entry = ledger(id)
        if (entry !== null) await tx.insert(s.mrLedger).values(entry)
        await saveStateWith(tx, row.runId, state)
        return id
      }))
    },
    async remove(runId: number, id: number, reopen?: SplitEventWrite, restore?: RunRestore) {
      return db.transaction(async (tx) => {
        const [res] = await tx.delete(a).where(and(eq(a.runId, runId), eq(a.id, id)))
        if (res.affectedRows === 0) return false
        if (reopen !== undefined) await writeEventWith(tx, reopen)
        if (restore !== undefined) {
          if (restore.ledger !== null) await tx.insert(s.mrLedger).values(restore.ledger)
          await saveStateWith(tx, runId, restore.state)
        }
        return true
      })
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
