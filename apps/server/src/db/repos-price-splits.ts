import { eq, and, inArray, sql, getTableColumns } from 'drizzle-orm'
import * as s from './schema'
import type { Db, DbOrTx } from './db-type'
import type { NewPendingSplit, PriceSplitPendingRepo, PriceSplitRepo, PriceSplitRow } from '../domain/repo-types'
import { isDuplicateKey } from './duplicate-key'
import { normTicker } from './repos-bars'
import { retryDeadlocks } from './retry-deadlocks'
import { makeSplitWriter, splitAt } from './split-writer'
import { writeClosing } from './repos-ib-settle'

export { amendmentRatio } from './split-writer'

export function getPriceSplitRepos(
  db: Db,
  opts: { sleep?: (ms: number) => Promise<void>; random?: () => number } = {},
): { priceSplitRepo: PriceSplitRepo; priceSplitPendingRepo: PriceSplitPendingRepo } {
  const sleep = opts.sleep ?? Bun.sleep
  const random = opts.random ?? Math.random
  const { writeGroup } = makeSplitWriter(db, (run) => retryDeadlocks(run, sleep, random))

  const priceSplitRepo = {
    async listForTicker(ticker): Promise<PriceSplitRow[]> {
      // the time of the record is read as epoch milliseconds by the database, so that the connection's time zone does not matter
      const rows = await db.select({ ...getTableColumns(s.priceSplits), recordedAtMs: sql<string | number>`unix_timestamp(${s.priceSplits.recordedAt}) * 1000` })
        .from(s.priceSplits).where(eq(s.priceSplits.ticker, normTicker(ticker))).orderBy(s.priceSplits.effectiveOn)
      return rows.map((r) => ({ ...r, recordedAtMs: Number(r.recordedAtMs) }))
    },
    recordGroup: (ticker, splits, bars, historyFrom) => writeGroup(ticker, splits, bars, { historyFrom, amend: true }),
    async recordOwner(split, answer?) {
      const row = { ticker: normTicker(split.ticker), effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, source: 'owner' as const }
      // A duplicate key of this insert alone means a row for that ticker and day exists: nothing is written. Any other error, a duplicate key
      // of the answer's own rows included, is the caller's.
      const insertRow = async (q: DbOrTx) => {
        try {
          await q.insert(s.priceSplits).values(row)
          return true
        } catch (e) {
          if (isDuplicateKey(e)) return false
          throw e
        }
      }
      if (answer === undefined) return { recorded: await insertRow(db), correctionId: null }
      return db.transaction(async (tx) => {
        if (!(await insertRow(tx))) return { recorded: false, correctionId: null }
        const { entry, replaceId, closing } = answer
        if (replaceId !== null) await tx.delete(s.ibCorrections).where(and(eq(s.ibCorrections.id, replaceId), eq(s.ibCorrections.runId, entry.runId)))
        const [inserted] = await tx.insert(s.ibCorrections).values(entry)
        if (closing !== undefined) await writeClosing(tx, entry.runId, closing)
        return { recorded: true, correctionId: inserted.insertId }
      })
    },
    async mergeOwner(ticker, ownerOn, providerOn, moves, close?) {
      return db.transaction(async (tx) => {
        const [res] = await tx.delete(s.priceSplits).where(and(splitAt(ticker, ownerOn), eq(s.priceSplits.source, 'owner')))
        if (res.affectedRows === 0) return false
        if (moves.length > 0) await tx.update(s.ibCorrections).set({ effectiveOn: providerOn }).where(inArray(s.ibCorrections.id, [...moves]))
        if (close !== undefined) await writeClosing(tx, close.runId, close.closing)
        return true
      })
    },
    async keepApart(ticker, ownerOn) {
      const [res] = await db.update(s.priceSplits).set({ keptApart: true }).where(and(splitAt(ticker, ownerOn), eq(s.priceSplits.source, 'owner')))
      return res.affectedRows > 0
    },
    async removeOwner(ticker, effectiveOn, close?) {
      const remove = async (q: DbOrTx) => {
        const [res] = await q.delete(s.priceSplits).where(and(splitAt(ticker, effectiveOn), eq(s.priceSplits.source, 'owner')))
        return res.affectedRows > 0
      }
      if (close === undefined) return remove(db)
      return db.transaction(async (tx) => {
        if (!(await remove(tx))) return false
        await writeClosing(tx, close.runId, close.closing)
        return true
      })
    },
  } satisfies PriceSplitRepo

  const pendingAt = (ticker: string, days: readonly string[]) => and(eq(s.priceSplitPending.ticker, normTicker(ticker)), inArray(s.priceSplitPending.effectiveOn, [...days]))
  const priceSplitPendingRepo = {
    async list(ticker) {
      // the times are read as epoch milliseconds by the database, so that the connection's time zone does not matter
      const rows = await db.select({
        ...getTableColumns(s.priceSplitPending),
        firstSeenAtMs: sql<string | number>`unix_timestamp(${s.priceSplitPending.firstSeenAt}) * 1000`,
        lastTriedAtMs: sql<string | number>`unix_timestamp(${s.priceSplitPending.lastTriedAt}) * 1000`,
      }).from(s.priceSplitPending).where(eq(s.priceSplitPending.ticker, normTicker(ticker))).orderBy(s.priceSplitPending.effectiveOn)
      return rows.map(({ firstSeenAt: _first, lastTriedAt: _last, ...r }) => ({ ...r, firstSeenAtMs: Number(r.firstSeenAtMs), lastTriedAtMs: Number(r.lastTriedAtMs) }))
    },
    async tickers() {
      const rows = await db.selectDistinct({ ticker: s.priceSplitPending.ticker }).from(s.priceSplitPending).orderBy(s.priceSplitPending.ticker)
      return rows.map((r) => r.ticker)
    },
    async put(rows: readonly NewPendingSplit[]) {
      if (rows.length === 0) return
      await db.insert(s.priceSplitPending).values(rows.map((r) => ({ ...r, ticker: normTicker(r.ticker) }))).onDuplicateKeyUpdate({
        set: { numerator: sql`values(${s.priceSplitPending.numerator})`, denominator: sql`values(${s.priceSplitPending.denominator})`, lastTriedAt: sql`now()` },
      })
    },
    async tried(ticker, days) {
      if (days.length === 0) return
      await db.update(s.priceSplitPending).set({ lastTriedAt: sql`now()` }).where(pendingAt(ticker, days))
    },
    async remove(ticker, days) {
      if (days.length === 0) return
      await db.delete(s.priceSplitPending).where(pendingAt(ticker, days))
    },
  } satisfies PriceSplitPendingRepo

  return { priceSplitRepo, priceSplitPendingRepo }
}
