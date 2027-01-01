import { and, desc, eq, getTableColumns, gt, gte, inArray, notExists, sql } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { isDuplicateKey } from './duplicate-key'
import { retryDeadlocks } from './retry-deadlocks'
import { lockRun, writeEventWith } from './repos-split-events'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import type {
  IbCancelBy, IbDayCancelRepo, IbDayCancelRow, IbDayLogRepo, IbDayNoticeRepo, IbDayPartRow, IbDayPlanRepo, NewIbDayLog, NewIbDayPart,
} from '../domain/ib/repo-types'

export async function insertDayLog(q: DbOrTx, { at, ...row }: NewIbDayLog): Promise<number> {
  // A TIMESTAMP column: the session is UTC, so FROM_UNIXTIME turns the epoch seconds into the UTC text the column stores.
  const [res] = await q.insert(s.ibDayLogs).values(at === undefined ? row : { ...row, createdAt: sql`FROM_UNIXTIME(${at})` })
  return res.insertId
}

export async function unplannedLogs(db: DbOrTx): ReturnType<IbDayLogRepo['unplanned']> {
  const t = s.ibDayLogs
  const p = s.ibDayPlans
  const newest = db.select({ id: sql<number>`max(${t.id})` }).from(t).where(inArray(t.kind, [...SENT_KINDS])).groupBy(t.runId, t.tradeDate)
  const planned = db.select({ id: p.id }).from(p).where(and(eq(p.runId, t.runId), eq(p.tradeDate, t.tradeDate), eq(p.voided, 0)))
  const rows = await db.select({ id: t.id, runId: t.runId, tradeDate: t.tradeDate, at: sql<string | number>`unix_timestamp(${t.createdAt})` })
    .from(t).where(and(inArray(t.id, newest), notExists(planned))).orderBy(t.id)
  return rows.map((r) => ({ ...r, at: Number(r.at) }))
}

const { voided: _voided, ...fullColumns } = getTableColumns(s.ibDayPlans)
const { stateJson: _state, explainJson: _explain, ...partColumns } = fullColumns

type PriceColumns = Pick<typeof s.ibDayPlans.$inferSelect, 'price' | 'priceSource' | 'priceAt' | 'candleSize' | 'candleStartAt'>
function partRow<R extends PriceColumns>({ price, priceSource, priceAt, candleSize, candleStartAt, ...row }: R) {
  const candle = candleSize === null ? null : { size: candleSize, startAt: candleStartAt! }
  return { ...row, price: price === null ? null : { price, source: priceSource!, at: priceAt, candle } }
}
const partValues = ({ price, ...p }: NewIbDayPart) => ({
  ...p, price: price?.price ?? null, priceSource: price?.source ?? null, priceAt: price?.at ?? null,
  candleSize: price?.candle?.size ?? null, candleStartAt: price?.candle?.startAt ?? null,
})

const markValues = (runId: number, tradeDate: string, by: IbCancelBy) => ({ runId, tradeDate, cause: by.cause, splitOn: by.cause === 'split' ? by.splitOn : null })

const cancelRow = (r: { tradeDate: string; cause: 'split' | 'pause'; splitOn: string | null }): IbDayCancelRow => ({
  tradeDate: r.tradeDate, by: r.cause === 'split' ? { cause: 'split', splitOn: r.splitOn! } : { cause: 'pause' },
})

export function getIbPlanRepos(db: DbOrTx) {
  const t = s.ibDayPlans
  const c = s.ibDayCancels
  const l = s.ibDayLogs
  const h = s.ibHolds
  const n = s.ibDayNotices
  // Two writers of an empty day can lock its gap together and deadlock on their inserts; the one rolled back finds the rows on its next try.
  const retried = <T>(run: () => Promise<T>) => retryDeadlocks(run, (ms) => new Promise<void>((done) => setTimeout(done, ms)), Math.random)
  const ofDay = (runId: number, day: string) => and(eq(t.runId, runId), eq(t.tradeDate, day))
  const live = eq(t.voided, 0)
  const storedParts = async (q: DbOrTx, runId: number, day: string) =>
    (await q.select({ part: t.part }).from(t).where(and(ofDay(runId, day), live)).for('update')).map((r) => r.part)
  const list = async (runId: number, dated: ReturnType<typeof gte>): Promise<IbDayPartRow[]> =>
    (await db.select(partColumns).from(t).where(and(eq(t.runId, runId), dated, live)).orderBy(t.tradeDate, t.part)).map(partRow)
  /** Gives the day's live parts its next `voided` number, and takes the cancel mark and the notices that were about them. */
  const voidDay = async (tx: DbOrTx, runId: number, day: string) => {
    const rows = await tx.select({ voided: t.voided }).from(t).where(ofDay(runId, day)).for('update')
    await tx.update(t).set({ voided: Math.max(0, ...rows.map((r) => r.voided)) + 1 }).where(and(ofDay(runId, day), live))
    await tx.delete(c).where(and(eq(c.runId, runId), eq(c.tradeDate, day)))
    await tx.delete(n).where(and(eq(n.runId, runId), eq(n.tradeDate, day), inArray(n.kind, ['books-changed', 'take-profit'])))
  }

  const ibDayPlanRepo = {
    async fix(parts: readonly NewIbDayPart[], log: NewIbDayLog, opts?: { again: boolean }) {
      const first = parts[0]
      if (first === undefined) return null
      const again = opts?.again === true
      try {
        return await retried(() => db.transaction(async (tx) => {
          // With `again` the day's live parts make way, so none of them is in the way of the new ones.
          const stored = again ? [] : await storedParts(tx, first.runId, first.tradeDate)
          const mark = await tx.select({ runId: c.runId }).from(c).where(and(eq(c.runId, first.runId), eq(c.tradeDate, first.tradeDate))).for('update')
          const has = (name: string) => parts.some((p) => p.part === name)
          if ((mark.length > 0) !== again || stored.some(has) || (has('limit') && stored.includes('close')) || (has('close') && !has('limit') && !stored.includes('limit'))) return null
          if (again) await voidDay(tx, first.runId, first.tradeDate)
          await tx.insert(t).values(parts.map(partValues))
          return insertDayLog(tx, log)
        }))
      } catch (e) {
        if (isDuplicateKey(e)) return null
        throw e
      }
    },
    async listFrom(runId, from) { return list(runId, gte(t.tradeDate, from)) },
    async forDates(runId, dates) { return dates.length === 0 ? [] : list(runId, inArray(t.tradeDate, [...dates])) },
    async full(runId, day) {
      return (await db.select(fullColumns).from(t).where(and(ofDay(runId, day), live)).orderBy(t.part)).map(partRow)
    },
    async voidedParts(runId, day) {
      return (await db.select().from(t).where(and(ofDay(runId, day), gt(t.voided, 0))).orderBy(desc(t.voided), t.part)).map(partRow)
    },
    async voidedDays(runId, from) {
      const rows = await db.select({ tradeDate: t.tradeDate, liveSince: sql<string | number | null>`max(case when ${t.voided} = 0 then ${t.fixedAt} end)` })
        .from(t).where(and(eq(t.runId, runId), gte(t.tradeDate, from))).groupBy(t.tradeDate).having(sql`max(${t.voided}) > 0`).orderBy(t.tradeDate)
      return rows.map((r) => ({ tradeDate: r.tradeDate, liveSince: r.liveSince === null ? null : Number(r.liveSince) }))
    },
    async backfill(parts) {
      const first = parts[0]
      if (first === undefined) return 0
      try {
        return await retried(() => db.transaction(async (tx) => {
          if ((await storedParts(tx, first.runId, first.tradeDate)).length > 0) return 0
          await tx.insert(t).values(parts.map(partValues))
          return parts.length
        }))
      } catch (e) {
        if (isDuplicateKey(e)) return 0
        throw e
      }
    },
  } satisfies IbDayPlanRepo

  const cancelColumns = { tradeDate: c.tradeDate, cause: c.cause, splitOn: c.splitOn }
  const ibDayCancelRepo = {
    async listFrom(runId, from) {
      return (await db.select(cancelColumns).from(c).where(and(eq(c.runId, runId), gte(c.tradeDate, from))).orderBy(c.tradeDate)).map(cancelRow)
    },
    async get(runId, day) {
      const rows = await db.select(cancelColumns).from(c).where(and(eq(c.runId, runId), eq(c.tradeDate, day)))
      return rows[0] === undefined ? null : cancelRow(rows[0])
    },
    async put(runId, day, by: IbCancelBy) {
      try {
        await db.insert(c).values(markValues(runId, day, by))
        return true
      } catch (e) {
        if (isDuplicateKey(e)) return false
        throw e
      }
    },
    async cancel({ runId, tradeDate: day, by, row, dayHoldTo, pause, event }) {
      return retried(() => db.transaction(async (tx) => {
        // The run's row first, as every writer of an event takes it: the plain reads below then see what the cancel before this one wrote.
        await lockRun(tx, runId)
        if (event !== undefined) await writeEventWith(tx, event)
        if (pause !== undefined) {
          const held = pause === 'owner' ? null : 'split-suspected'
          await tx.update(s.strategyRuns).set({ status: 'paused', pauseCause: null }).where(eq(s.strategyRuns.id, runId))
          await tx.update(s.ibRuns).set({ holdReason: held }).where(eq(s.ibRuns.runId, runId))
          await tx.insert(h).values({ runId, fromDate: day, toDate: null, reason: held ?? 'owner', ...(pause === 'owner' ? {} : pause) })
        }
        if (row === null) return null
        const marked = await tx.select({ runId: c.runId }).from(c).where(and(eq(c.runId, runId), eq(c.tradeDate, day))).for('update')
        if (marked.length === 0) await tx.insert(c).values(markValues(runId, day, by))
        else {
          const rows = await tx.select({ id: l.id }).from(l).where(and(eq(l.runId, runId), eq(l.tradeDate, day), eq(l.kind, 'cancelled'))).limit(1)
          if (rows.length > 0) return null
        }
        const logId = await insertDayLog(tx, row)
        const held = await tx.select({ id: h.id }).from(h).where(and(eq(h.runId, runId), eq(h.reason, 'no-data'), eq(h.fromDate, day))).limit(1)
        if (held.length === 0) await tx.insert(h).values({ runId, fromDate: day, toDate: dayHoldTo, reason: 'no-data' })
        return logId
      }))
    },
  } satisfies IbDayCancelRepo

  return { ibDayPlanRepo, ibDayCancelRepo }
}

export function ibDayNoticeRepo(db: DbOrTx) {
  // The no-op update keeps the row that is there, as a settled-day mark does.
  return {
    async has(runId, tradeDate, kind) {
      const rows = await db.select({ runId: s.ibDayNotices.runId }).from(s.ibDayNotices)
        .where(and(eq(s.ibDayNotices.runId, runId), eq(s.ibDayNotices.tradeDate, tradeDate), eq(s.ibDayNotices.kind, kind))).limit(1)
      return rows.length > 0
    },
    async get(runId, tradeDate, kind) {
      const rows = await db.select({ price: s.ibDayNotices.price }).from(s.ibDayNotices)
        .where(and(eq(s.ibDayNotices.runId, runId), eq(s.ibDayNotices.tradeDate, tradeDate), eq(s.ibDayNotices.kind, kind))).limit(1)
      return rows[0] ?? null
    },
    async put(runId, tradeDate, kind, price) {
      await db.insert(s.ibDayNotices).values({ runId, tradeDate, kind, price: price ?? null }).onDuplicateKeyUpdate({ set: { runId: sql`${s.ibDayNotices.runId}` } })
    },
    async remove(runId, tradeDate, kind) {
      await db.delete(s.ibDayNotices).where(and(eq(s.ibDayNotices.runId, runId), eq(s.ibDayNotices.tradeDate, tradeDate), eq(s.ibDayNotices.kind, kind)))
    },
  } satisfies IbDayNoticeRepo
}
