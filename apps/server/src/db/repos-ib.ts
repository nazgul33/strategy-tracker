import { eq, and, desc, gte, isNull, isNotNull, inArray, sql, getTableColumns } from 'drizzle-orm'
import { INFINITE_BUYING } from '@st/strategies/infinite-buying'
import * as s from './schema'
import { lightFields } from '../domain/ib/log-light'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import type { Db, DbOrTx } from './db-type'
import { normTicker } from './repos-bars'
import { isDuplicateKey } from './duplicate-key'
import { getIbPendingRepo } from './repos-ib-pending'
import { rebookFills } from './repos-ib-rebook'
import { withoutNullBrokerFillId } from './pending-broker-key'
import { getIbSettleRepos, writeClosing } from './repos-ib-settle'
import { getIbReverseRepo, rewriteReverseChanges } from './repos-ib-reverse'
import {
  IbNameTakenError,
  type IbClosing, type IbCorrectionRepo, type IbCycleRepo, type IbDayLogRepo, type IbDayNoticeRepo, type IbFillRepo, type IbHoldRepo,
  type IbRefPriceRepo, type IbRefPriceRow,
  type IbRepos, type IbRunRepo, type IbRunRow,
} from '../domain/ib/repo-types'

/** `write`, and with a closing (an accepted cycle end) its record in the same transaction: nothing of either stays when one fails. */
async function inTransaction<T>(db: Db, closing: IbClosing | undefined, runId: number, write: (q: DbOrTx) => Promise<T>): Promise<T> {
  if (closing === undefined) return write(db)
  return db.transaction(async (tx) => {
    const out = await write(tx)
    await writeClosing(tx, runId, closing)
    return out
  })
}

// Key order is the IbRunRow key order.
const ibRunColumns = {
  id: s.strategyRuns.id, strategyKey: s.strategyRuns.strategyKey, ticker: s.strategyRuns.ticker, name: s.strategyRuns.name,
  costPpm: s.strategyRuns.costPpm, status: s.strategyRuns.status, createdAt: s.strategyRuns.createdAt,
  splits: s.ibRuns.splits, poolCents: s.ibRuns.poolCents, volatilityPpm: s.ibRuns.volatilityPpm, compounding: s.ibRuns.compounding,
  takeProfitPpm: s.ibRuns.takeProfitPpm, takeProfitType: s.ibRuns.takeProfitType, acceptancePpm: s.ibRuns.acceptancePpm,
  firstBigPpm: s.ibRuns.firstBigPpm, midBigPpm: s.ibRuns.midBigPpm, ladderCoverPpm: s.ibRuns.ladderCoverPpm, ladderMaxRows: s.ibRuns.ladderMaxRows,
  holdReason: s.ibRuns.holdReason, assumeFrom: s.ibRuns.assumeFrom, reverseAboveTenths: s.ibRuns.reverseAboveTenths,
  reverseOnPrice: s.ibRuns.reverseOnPrice, closedOn: s.ibRuns.closedOn,
}

export function getIbRepos(db: DbOrTx): IbRepos {
  // A fresh builder per call; each chain calls .where/.orderBy at most once.
  const runs = () => db.select(ibRunColumns).from(s.strategyRuns).innerJoin(s.ibRuns, eq(s.ibRuns.runId, s.strategyRuns.id))

  const ibRunRepo = {
    async list(): Promise<IbRunRow[]> { return runs().orderBy(s.strategyRuns.id) },
    async get(id: number): Promise<IbRunRow | null> {
      const rows = await runs().where(eq(s.strategyRuns.id, id))
      return rows[0] ?? null
    },
    async create(input) {
      try {
        return await db.transaction(async (tx) => {
          const [res] = await tx.insert(s.strategyRuns).values({ strategyKey: INFINITE_BUYING, ticker: input.ticker, name: input.name, costPpm: input.costPpm })
          const runId = res.insertId
          await tx.insert(s.ibRuns).values({
            runId, splits: input.splits, poolCents: input.poolCents, volatilityPpm: input.volatilityPpm, takeProfitPpm: input.takeProfitPpm,
            takeProfitType: input.takeProfitType, acceptancePpm: input.acceptancePpm, firstBigPpm: input.firstBigPpm, midBigPpm: input.midBigPpm,
            ladderCoverPpm: input.ladderCoverPpm, ladderMaxRows: input.ladderMaxRows, compounding: input.compounding, assumeFrom: input.startDate,
            reverseAboveTenths: input.reverseAboveTenths ?? null, reverseOnPrice: input.reverseOnPrice ?? false,
          })
          await tx.insert(s.ibCycles).values({
            runId, seq: 1, startDate: input.startDate, poolCents: input.poolCents, surplusCents: 0, splits: input.splits,
            volatilityPpm: input.volatilityPpm, costPpm: input.costPpm, openFillId: 0, reverseAboveTenths: input.reverseAboveTenths ?? null,
            reverseOnPrice: input.reverseOnPrice ?? false,
          })
          if (input.brokerAccountId !== undefined) await tx.insert(s.runBrokers).values({ runId, accountId: input.brokerAccountId })
          return runId
        })
      } catch (e) {
        if (isDuplicateKey(e, 'strategy_runs_name_unique')) throw new IbNameTakenError(input.name)
        throw e
      }
    },
    async updateStatus(id, status, holdReason, closedOn) {
      await db.transaction(async (tx) => {
        const has = await tx.select({ runId: s.ibRuns.runId }).from(s.ibRuns).where(eq(s.ibRuns.runId, id))
        if (has.length === 0) return
        await tx.update(s.strategyRuns).set({ status }).where(eq(s.strategyRuns.id, id))
        await tx.update(s.ibRuns).set({
          holdReason,
          ...(status === 'closed' && closedOn !== undefined ? { closedOn: sql`COALESCE(${s.ibRuns.closedOn}, ${closedOn})` } : {}),
        }).where(eq(s.ibRuns.runId, id))
      })
    },
    async updateSettings(id, v, costPpm, rewrite, latestEnded = false) {
      if (rewrite !== undefined && rewrite.runId !== id) throw new Error(`ib reverse rewrite for run ${rewrite.runId} was given with the settings of run ${id}`)
      await db.transaction(async (tx) => {
        const has = await tx.select({ runId: s.ibRuns.runId }).from(s.ibRuns).where(eq(s.ibRuns.runId, id))
        if (has.length === 0) return
        await tx.update(s.ibRuns).set({
          splits: v.splits, poolCents: v.poolCents, volatilityPpm: v.volatilityPpm, compounding: v.compounding, takeProfitPpm: v.takeProfitPpm,
          takeProfitType: v.takeProfitType, acceptancePpm: v.acceptancePpm, firstBigPpm: v.firstBigPpm, midBigPpm: v.midBigPpm,
          ladderCoverPpm: v.ladderCoverPpm, ladderMaxRows: v.ladderMaxRows,
          ...(v.reverseAboveTenths === undefined ? {} : { reverseAboveTenths: v.reverseAboveTenths }),
          ...(v.reverseOnPrice === undefined ? {} : { reverseOnPrice: v.reverseOnPrice }),
        }).where(eq(s.ibRuns.runId, id))
        if (costPpm !== undefined) await tx.update(s.strategyRuns).set({ costPpm }).where(eq(s.strategyRuns.id, id))
        const latest = await tx.select({ id: s.ibCycles.id }).from(s.ibCycles).where(eq(s.ibCycles.runId, id)).orderBy(desc(s.ibCycles.seq)).limit(1)
        if (costPpm !== undefined && !latestEnded && latest[0]) await tx.update(s.ibCycles).set({ costPpm }).where(eq(s.ibCycles.id, latest[0].id))
        if (rewrite !== undefined) await rewriteReverseChanges(tx, id, rewrite)
      })
    },
  } satisfies IbRunRepo

  const ibCycleRepo = {
    async listForRun(runId) { return db.select().from(s.ibCycles).where(eq(s.ibCycles.runId, runId)).orderBy(s.ibCycles.seq) },
    async latest(runId) {
      const rows = await db.select().from(s.ibCycles).where(eq(s.ibCycles.runId, runId)).orderBy(desc(s.ibCycles.seq)).limit(1)
      return rows[0] ?? null
    },
    async open(cycle) {
      const [res] = await db.insert(s.ibCycles).values(cycle)
      return res.insertId
    },
  } satisfies IbCycleRepo

  // `settle_id` is the settle record's link, not a part of a fill.
  const { settleId: _settleId, ...fillColumns } = getTableColumns(s.ibFills)
  const ibFillRepo = {
    async listForRun(runId) { return (await db.select(fillColumns).from(s.ibFills).where(eq(s.ibFills.runId, runId)).orderBy(s.ibFills.filledOn, s.ibFills.id)).map(withoutNullBrokerFillId) },
    async get(runId, id) {
      const rows = await db.select(fillColumns).from(s.ibFills).where(and(eq(s.ibFills.id, id), eq(s.ibFills.runId, runId)))
      return rows[0] === undefined ? null : withoutNullBrokerFillId(rows[0])
    },
    async insert(f, closing) {
      return inTransaction(db, closing, f.runId, async (q) => (await q.insert(s.ibFills).values(f))[0].insertId)
    },
    async insertMany(runId, fs, closing) {
      return db.transaction(async (tx) => {
        const ids: number[] = []
        for (const f of fs) {
          if (f.runId !== runId) throw new Error(`insertMany: fill.runId ${f.runId} differs from runId ${runId}`)
          ids.push((await tx.insert(s.ibFills).values(f))[0].insertId)
        }
        if (closing !== undefined) await writeClosing(tx, runId, closing)
        return ids
      })
    },
    async update(runId, id, p, closing) {
      await inTransaction(db, closing, runId, async (q) => {
        await q.update(s.ibFills)
          .set({
            side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn, orderKind: p.orderKind,
            ...(p.dayPart === undefined ? {} : { dayPart: p.dayPart }),
            // A fill the owner edited is no longer the app's assumption.
            source: sql`CASE WHEN ${s.ibFills.source} = 'assumed' THEN 'manual' ELSE ${s.ibFills.source} END`,
          })
          .where(and(eq(s.ibFills.id, id), eq(s.ibFills.runId, runId)))
      })
    },
    async deleteById(runId, id, closing) {
      await inTransaction(db, closing, runId, async (q) => { await q.delete(s.ibFills).where(and(eq(s.ibFills.id, id), eq(s.ibFills.runId, runId))) })
    },
    async rebook(runId, plan) { return rebookFills(db, runId, plan) },
    async settleWrittenIds(runId) {
      const rows = await db.select({ id: s.ibFills.id }).from(s.ibFills).where(and(eq(s.ibFills.runId, runId), isNotNull(s.ibFills.settleId)))
      return new Set(rows.map((r) => r.id))
    },
  } satisfies IbFillRepo

  const ibCorrectionRepo = {
    async listForRun(runId) {
      return db.select().from(s.ibCorrections).where(eq(s.ibCorrections.runId, runId)).orderBy(s.ibCorrections.effectiveOn, s.ibCorrections.id)
    },
    async insert(c, closing) {
      return inTransaction(db, closing, c.runId, async (q) => (await q.insert(s.ibCorrections).values(c))[0].insertId)
    },
    async deleteById(runId, id) {
      await db.delete(s.ibCorrections).where(and(eq(s.ibCorrections.id, id), eq(s.ibCorrections.runId, runId)))
    },
  } satisfies IbCorrectionRepo

  const ibHoldRepo = {
    async listForRun(runId) { return db.select().from(s.ibHolds).where(eq(s.ibHolds.runId, runId)).orderBy(s.ibHolds.fromDate, s.ibHolds.id) },
    async insert(h) {
      const [res] = await db.insert(s.ibHolds).values(h)
      return res.insertId
    },
    async closeOpen(runId, toDate) {
      const [res] = await db.update(s.ibHolds).set({ toDate }).where(and(eq(s.ibHolds.runId, runId), isNull(s.ibHolds.toDate)))
      return res.affectedRows
    },
    async removeDayHold(runId, day) {
      const [res] = await db.delete(s.ibHolds).where(and(eq(s.ibHolds.runId, runId), eq(s.ibHolds.reason, 'no-data'), eq(s.ibHolds.fromDate, day)))
      return res.affectedRows
    },
  } satisfies IbHoldRepo

  const refWhere = (ticker: string, tradeDate: string) => and(eq(s.ibReferencePrices.ticker, normTicker(ticker)), eq(s.ibReferencePrices.tradeDate, tradeDate))
  async function getRef(ticker: string, tradeDate: string): Promise<IbRefPriceRow | null> {
    const rows = await db.select().from(s.ibReferencePrices).where(refWhere(ticker, tradeDate))
    return rows[0] ?? null
  }
  const ibRefPriceRepo = {
    get: getRef,
    async insertIfAbsent(row): Promise<{ row: IbRefPriceRow; inserted: boolean }> {
      const ticker = normTicker(row.ticker)
      const [res] = await db.insert(s.ibReferencePrices).ignore().values({ ticker, tradeDate: row.tradeDate, price: row.price, source: row.source })
      const stored = await getRef(ticker, row.tradeDate)
      if (!stored) throw new Error(`reference price missing after insert: ${ticker} ${row.tradeDate}`)
      return { row: stored, inserted: res.affectedRows === 1 }
    },
  } satisfies IbRefPriceRepo

  // The state of a row lists every open assumed day: only its cycle number leaves the database, and an unreadable state is a null.
  // The time is read as epoch seconds by the database, so that the connection's time zone and string dates do not matter.
  const sentRows = async (where: ReturnType<typeof and>) => {
    const seqType = sql`JSON_TYPE(JSON_EXTRACT(${s.ibDayLogs.stateJson}, '$.cycleSeq'))`
    const rows = await db.select({
      id: s.ibDayLogs.id, tradeDate: s.ibDayLogs.tradeDate, ordersJson: s.ibDayLogs.ordersJson,
      cycleSeq: sql<string | number | null>`CASE WHEN JSON_VALID(${s.ibDayLogs.stateJson}) AND ${seqType} = 'INTEGER' THEN CAST(JSON_VALUE(${s.ibDayLogs.stateJson}, '$.cycleSeq') AS SIGNED) END`,
      sentAt: sql<string | number>`unix_timestamp(${s.ibDayLogs.createdAt})`, delivery: s.ibDayLogs.delivery,
    }).from(s.ibDayLogs).where(where).orderBy(s.ibDayLogs.id)
    return rows.map((r) => ({ ...r, cycleSeq: r.cycleSeq === null ? null : Number(r.cycleSeq), sentAt: Number(r.sentAt) }))
  }
  // A field leaves the database only when the state holds it as the type named; the price strings are checked and read in JavaScript.
  const stateField = (path: string, type: 'STRING' | 'INTEGER') =>
    sql`CASE WHEN JSON_VALID(${s.ibDayLogs.stateJson}) AND JSON_TYPE(JSON_EXTRACT(${s.ibDayLogs.stateJson}, ${path})) = ${type} THEN JSON_VALUE(${s.ibDayLogs.stateJson}, ${path}) END`
  const ibDayLogRepo = {
    async listLight(runId) {
      const rows = await db.select({
        id: s.ibDayLogs.id, tradeDate: s.ibDayLogs.tradeDate, kind: s.ibDayLogs.kind, at: sql<string | number>`unix_timestamp(${s.ibDayLogs.createdAt})`,
        cycleSeq: sql<string | number | null>`CAST(${stateField('$.cycleSeq', 'INTEGER')} AS SIGNED)`,
        kindOf: stateField('$.kind', 'STRING'), reverseDay: sql<string | number | null>`CAST(${stateField('$.reverseDay', 'INTEGER')} AS SIGNED)`,
        t: sql<string | null>`${stateField('$.t', 'STRING')}`, refPrice: sql<string | null>`${stateField('$.ref.price', 'STRING')}`,
        refSource: sql<string | null>`${stateField('$.ref.source', 'STRING')}`, lastClose: sql<string | null>`${stateField('$.lastClose', 'STRING')}`,
      }).from(s.ibDayLogs).where(eq(s.ibDayLogs.runId, runId)).orderBy(s.ibDayLogs.id)
      return rows.map(({ kindOf, at, ...r }) => ({
        id: r.id, tradeDate: r.tradeDate, kind: r.kind, at: Number(at), cycleSeq: r.cycleSeq === null ? null : Number(r.cycleSeq),
        ...lightFields({ kind: kindOf as string | null, reverseDay: r.reverseDay, t: r.t, refPrice: r.refPrice, refSource: r.refSource, lastClose: r.lastClose }),
      }))
    },
    async listForDate(runId, tradeDate) {
      const rows = await db.select({ ...getTableColumns(s.ibDayLogs), at: sql<string | number>`unix_timestamp(${s.ibDayLogs.createdAt})` })
        .from(s.ibDayLogs).where(and(eq(s.ibDayLogs.runId, runId), eq(s.ibDayLogs.tradeDate, tradeDate))).orderBy(s.ibDayLogs.id)
      return rows.map((r) => ({ ...r, at: Number(r.at) }))
    },
    async insert({ at, ...row }) {
      // A TIMESTAMP column: the session is UTC, so FROM_UNIXTIME turns the epoch seconds into the UTC text the column stores.
      const [res] = await db.insert(s.ibDayLogs).values(at === undefined ? row : { ...row, createdAt: sql`FROM_UNIXTIME(${at})` })
      return res.insertId
    },
    async get(runId, id) {
      const rows = await db.select().from(s.ibDayLogs).where(and(eq(s.ibDayLogs.id, id), eq(s.ibDayLogs.runId, runId)))
      return rows[0] ?? null
    },
    async latestForDate(runId, tradeDate, kinds) {
      if (kinds.length === 0) return null
      // No state, orders or explanation: the callers ask whether a row is there, or read its kind or delivery.
      const t = s.ibDayLogs
      const rows = await db.select({ id: t.id, runId: t.runId, tradeDate: t.tradeDate, kind: t.kind, engineVersion: t.engineVersion, createdAt: t.createdAt, delivery: t.delivery })
        .from(t).where(and(eq(t.runId, runId), eq(t.tradeDate, tradeDate), inArray(t.kind, [...kinds])))
        .orderBy(desc(t.id)).limit(1)
      return rows[0] ?? null
    },
    async setDelivery(id, delivery) {
      await db.update(s.ibDayLogs).set({ delivery }).where(eq(s.ibDayLogs.id, id))
    },
    async sweepPendingDelivery() {
      const [res] = await db.update(s.ibDayLogs).set({ delivery: 'none' }).where(eq(s.ibDayLogs.delivery, 'pending'))
      return res.affectedRows
    },
    async listSent(runId, from) {
      return sentRows(and(eq(s.ibDayLogs.runId, runId), gte(s.ibDayLogs.tradeDate, from), inArray(s.ibDayLogs.kind, [...SENT_KINDS])))
    },
    async sentForDates(runId, tradeDates) {
      if (tradeDates.length === 0) return []
      return sentRows(and(eq(s.ibDayLogs.runId, runId), inArray(s.ibDayLogs.tradeDate, [...tradeDates]), inArray(s.ibDayLogs.kind, [...SENT_KINDS])))
    },
  } satisfies IbDayLogRepo

  // The no-op update keeps the row that is there, as a settled-day mark does.
  const ibDayNoticeRepo = {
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

  const { ibSettledDayRepo, ibSettleRepo } = getIbSettleRepos(db)
  const ibPendingRepo = getIbPendingRepo(db)

  const ibReverseChangeRepo = getIbReverseRepo(db)

  return { ibRunRepo, ibCycleRepo, ibFillRepo, ibCorrectionRepo, ibHoldRepo, ibRefPriceRepo, ibDayLogRepo, ibSettledDayRepo, ibSettleRepo, ibDayNoticeRepo, ibPendingRepo, ibReverseChangeRepo }
}
