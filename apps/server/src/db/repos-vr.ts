import { eq, and, or, gte, inArray, desc, exists, count } from 'drizzle-orm'
import { VALUE_REBALANCING } from '@st/strategies/value-rebalancing'
import * as s from './schema'
import type { Db } from './db-type'
import { isDuplicateKey } from './duplicate-key'
import { linkReads } from '../domain/capture-reads'
import { writeRecord } from '../domain/vision-records'
import type { DecisionRecord, IntakeReads, NewVisionDecision } from '../domain/vision-records-types'
import { getVisionRecordRepos } from './repos-vision-records'
import { getVrNoticeRepos } from './repos-vr-notices'
import { getVrShownRepos, shownValues } from './repos-vr-shown'
import {
  VR_REJECTED_LIMIT, VrNameTakenError, VrPendingChangedError, type VrIdempotencyWrite,
  type NewVrPending, type SharedRunRepo, type VrCashRepo, type VrCycleRepo, type VrFillRepo, type VrPendingRepo, type VrPendingStatus, type VrRunRepo, type VrRunRow,
} from '../domain/vr/repo-types'

/** A decision belongs to the run it is written for: anything else is a caller's bug, refused before anything is written. */
function checkDecision(runId: number, decision: NewVisionDecision | null) {
  if (decision !== null && decision.runId !== runId) throw new Error(`decision of run ${decision.runId} given for run ${runId}`)
}

const sharedColumns = {
  id: s.strategyRuns.id, strategyKey: s.strategyRuns.strategyKey, ticker: s.strategyRuns.ticker, name: s.strategyRuns.name,
  costPpm: s.strategyRuns.costPpm, status: s.strategyRuns.status, createdAt: s.strategyRuns.createdAt,
}
// Key order is the VrRunRow key order.
const vrRunColumns = {
  ...sharedColumns, g: s.vrRuns.g, formula: s.vrRuns.formula, bandPpm: s.vrRuns.bandPpm,
  spendLimitPpm: s.vrRuns.spendLimitPpm, cycleDepositCents: s.vrRuns.cycleDepositCents, initialVCents: s.vrRuns.initialVCents,
}

/** Inserts one row; with an idempotency key the key row is written in the same transaction. Returns the new id. */
async function keyedInsert<T extends typeof s.vrFills | typeof s.vrCashMoves>(db: Db, table: T, row: T['$inferInsert'] & { runId: number }, idem?: VrIdempotencyWrite): Promise<number> {
  if (!idem) {
    const [res] = await db.insert(table).values(row)
    return res.insertId
  }
  return db.transaction(async (tx) => {
    const [res] = await tx.insert(table).values(row)
    await tx.insert(s.vrIdempotencyKeys).values({ runId: row.runId, idemKey: idem.key, route: idem.route, bodyHash: idem.bodyHash, entityId: res.insertId })
    return res.insertId
  })
}

export function getVrRepos(db: Db) {
  // A fresh builder per call; each chain calls .where/.orderBy at most once.
  const runs = () => db.select(vrRunColumns).from(s.strategyRuns).innerJoin(s.vrRuns, eq(s.vrRuns.runId, s.strategyRuns.id))

  const sharedRunRepo = {
    async getMany(ids: number[]) {
      if (ids.length === 0) return []
      return db.select(sharedColumns).from(s.strategyRuns).where(inArray(s.strategyRuns.id, ids)).orderBy(s.strategyRuns.id)
    },
  } satisfies SharedRunRepo

  const vrRunRepo = {
    async list(): Promise<VrRunRow[]> { return runs().orderBy(s.strategyRuns.id) },
    async get(id: number): Promise<VrRunRow | null> {
      const rows = await runs().where(eq(s.strategyRuns.id, id))
      return rows[0] ?? null
    },
    async create(input) {
      try {
        return await db.transaction(async (tx) => {
          const [res] = await tx.insert(s.strategyRuns).values({ strategyKey: VALUE_REBALANCING, ticker: input.ticker, name: input.name, costPpm: input.costPpm })
          const runId = res.insertId
          await tx.insert(s.vrRuns).values({
            runId, g: input.g, formula: input.formula, bandPpm: input.bandPpm, spendLimitPpm: input.spendLimitPpm,
            cycleDepositCents: input.cycleDepositCents, initialVCents: input.initialVCents,
          })
          await tx.insert(s.vrCashMoves).values({ runId, kind: 'open', amountCents: input.openingCashCents, movedOn: input.openedOn, note: null, cycleId: null })
          return runId
        })
      } catch (e) {
        if (isDuplicateKey(e, 'strategy_runs_name_unique')) throw new VrNameTakenError(input.name)
        throw e
      }
    },
    async updateStatus(id, status) {
      const hasVrRow = exists(db.select({ runId: s.vrRuns.runId }).from(s.vrRuns).where(eq(s.vrRuns.runId, s.strategyRuns.id)))
      await db.update(s.strategyRuns).set({ status }).where(and(eq(s.strategyRuns.id, id), hasVrRow))
    },
    async updateSettings(id, v) {
      await db.update(s.vrRuns)
        .set({ g: v.g, formula: v.formula, bandPpm: v.bandPpm, spendLimitPpm: v.spendLimitPpm, cycleDepositCents: v.cycleDepositCents })
        .where(eq(s.vrRuns.runId, id))
    },
  } satisfies VrRunRepo

  const vrCycleRepo = {
    async listForRun(runId) { return db.select().from(s.vrCycles).where(eq(s.vrCycles.runId, runId)).orderBy(s.vrCycles.seq) },
    async latest(runId) {
      const rows = await db.select().from(s.vrCycles).where(eq(s.vrCycles.runId, runId)).orderBy(desc(s.vrCycles.seq)).limit(1)
      return rows[0] ?? null
    },
    async open(cycle, deposit) {
      return db.transaction(async (tx) => {
        const [res] = await tx.insert(s.vrCycles).values(cycle)
        const cycleId = res.insertId
        if (deposit) await tx.insert(s.vrCashMoves).values({ ...deposit, cycleId })
        const [row] = await tx.select().from(s.vrCycles).where(eq(s.vrCycles.id, cycleId))
        if (!row) throw new Error('cycle missing after open')
        return row
      })
    },
  } satisfies VrCycleRepo

  const vrFillRepo = {
    async listForRun(runId) { return db.select().from(s.vrFills).where(eq(s.vrFills.runId, runId)).orderBy(s.vrFills.filledOn, s.vrFills.id) },
    async get(runId, id) {
      const rows = await db.select().from(s.vrFills).where(and(eq(s.vrFills.id, id), eq(s.vrFills.runId, runId)))
      return rows[0] ?? null
    },
    async insert(f, idem?) { return keyedInsert(db, s.vrFills, f, idem) },
    async update(runId, id, p) {
      await db.update(s.vrFills)
        .set({ side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn, ...(p.orderPrice === undefined ? {} : { orderPrice: p.orderPrice }) })
        .where(and(eq(s.vrFills.id, id), eq(s.vrFills.runId, runId)))
    },
    async deleteById(runId, id) {
      await db.delete(s.vrFills).where(and(eq(s.vrFills.id, id), eq(s.vrFills.runId, runId)))
    },
  } satisfies VrFillRepo

  const vrCashRepo = {
    async listForRun(runId) { return db.select().from(s.vrCashMoves).where(eq(s.vrCashMoves.runId, runId)).orderBy(s.vrCashMoves.movedOn, s.vrCashMoves.id) },
    async get(runId, id) {
      const rows = await db.select().from(s.vrCashMoves).where(and(eq(s.vrCashMoves.id, id), eq(s.vrCashMoves.runId, runId)))
      return rows[0] ?? null
    },
    async insert(m, idem?) { return keyedInsert(db, s.vrCashMoves, m, idem) },
    async update(runId, id, p) {
      await db.update(s.vrCashMoves)
        .set({ amountCents: p.amountCents, movedOn: p.movedOn, note: p.note })
        .where(and(eq(s.vrCashMoves.id, id), eq(s.vrCashMoves.runId, runId)))
    },
    async deleteById(runId, id) {
      await db.delete(s.vrCashMoves).where(and(eq(s.vrCashMoves.id, id), eq(s.vrCashMoves.runId, runId)))
    },
  } satisfies VrCashRepo

  // Every guarded write is one UPDATE ... WHERE status = 'pending', checked by affectedRows.
  const pendingWhere = (runId: number, id: number) =>
    and(eq(s.vrPendingFills.id, id), eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'pending'))
  async function hasPendingWithStatus(captureId: number, status?: VrPendingStatus) {
    const rows = await db.select({ id: s.vrPendingFills.id }).from(s.vrPendingFills)
      .where(status === undefined ? eq(s.vrPendingFills.captureId, captureId) : and(eq(s.vrPendingFills.captureId, captureId), eq(s.vrPendingFills.status, status))).limit(1)
    return rows.length > 0
  }

  async function insertRows(tx: Pick<Db, 'insert'>, rows: NewVrPending[]) {
    const ids: number[] = []
    for (const r of rows) {
      const [res] = await tx.insert(s.vrPendingFills).values({
        runId: r.runId, captureId: r.captureId, side: r.side, shares: r.shares, price: r.price, fee: r.fee,
        filledOn: r.filledOn, dateRead: r.dateRead, dupPrice: r.dupPrice, orderPrice: r.orderPrice,
        dupKind: r.dupKind ?? null, dupOn: r.dupOn ?? null, dupShares: r.dupShares ?? null, dupOrderPrice: r.dupOrderPrice ?? null,
        orderType: r.orderType ?? null, orderedShares: r.orderedShares ?? null, orderTime: r.orderTime ?? null,
      })
      ids.push(res.insertId)
    }
    return ids
  }

  const vrPendingRepo = {
    async listForRun(runId, status?) {
      return db.select().from(s.vrPendingFills)
        .where(status === undefined ? eq(s.vrPendingFills.runId, runId) : and(eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, status)))
        .orderBy(s.vrPendingFills.filledOn, s.vrPendingFills.id)
    },
    async get(runId, id) {
      const rows = await db.select().from(s.vrPendingFills).where(and(eq(s.vrPendingFills.id, id), eq(s.vrPendingFills.runId, runId)))
      return rows[0] ?? null
    },
    async insertMany(rows) {
      if (rows.length === 0) return []
      return db.transaction((tx) => insertRows(tx, rows))
    },
    async insertCapture(rows, shown, reads?: IntakeReads) {
      if (rows.length === 0 && shown.length === 0 && (reads === undefined || reads.others.length === 0)) return []
      return db.transaction(async (tx) => {
        const ids = await insertRows(tx, rows)
        const values = shown.map((r) => {
          if (r.pendingIndex === undefined) return shownValues(r)
          const id = Number.isInteger(r.pendingIndex) ? ids[r.pendingIndex] : undefined
          if (id === undefined) throw new Error(`insertCapture: pendingIndex ${r.pendingIndex} is outside the ${rows.length} rows`)
          return shownValues({ ...r, pendingId: id })
        })
        for (const v of values) if (v.fillId === null && v.pendingId === null) throw new Error('insertCapture: a shown record needs a fillId or a pendingId')
        if (values.length > 0) await tx.insert(s.vrCaptureShown).values(values)
        if (reads !== undefined) await getVisionRecordRepos(db).captureReadRepo.insertMany(tx, linkReads('vr', ids, reads))
        return ids
      })
    },
    async update(runId, id, p) {
      const [res] = await db.update(s.vrPendingFills)
        .set({
          side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn,
          ...(p.orderPrice === undefined ? {} : { orderPrice: p.orderPrice }), ...(p.dateRead === undefined ? {} : { dateRead: p.dateRead }),
          ...(p.dupPrice === undefined ? {} : {
            dupPrice: p.dupPrice, dupKind: p.dupKind ?? null, dupOn: p.dupOn ?? null, dupShares: p.dupShares ?? null, dupOrderPrice: p.dupOrderPrice ?? null,
          }),
        })
        .where(pendingWhere(runId, id))
      return res.affectedRows > 0
    },
    async confirm(runId, id, fill, record: DecisionRecord) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      checkDecision(runId, record.decision)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.vrPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return null
        const [ins] = await tx.insert(s.vrFills).values(fill)
        await writeRecord(tx, record)
        return ins.insertId
      })
    },
    async confirmReplacing({ runId, rowIds, deleteFillIds, fills, records }) {
      if (fills.some((f) => f.runId !== runId)) throw new Error(`confirmReplacing: a fill of another run than ${runId}`)
      if (!Array.isArray(records) || records.length !== rowIds.length) throw new Error(`confirmReplacing: ${records?.length ?? 'no'} records for ${rowIds.length} rows`)
      for (const r of records) checkDecision(runId, r.decision)
      return db.transaction(async (tx) => {
        for (const id of rowIds) {
          const [res] = await tx.update(s.vrPendingFills).set({ status: 'confirmed' }).where(pendingWhere(runId, id))
          if (res.affectedRows === 0) throw new VrPendingChangedError()
        }
        for (const id of deleteFillIds) {
          const [res] = await tx.delete(s.vrFills).where(and(eq(s.vrFills.id, id), eq(s.vrFills.runId, runId)))
          if (res.affectedRows === 0) throw new VrPendingChangedError()
        }
        const ids: number[] = []
        for (const f of fills) ids.push((await tx.insert(s.vrFills).values(f))[0].insertId)
        for (const r of records) await writeRecord(tx, r)
        return ids
      })
    },
    async reject(runId, id, record: DecisionRecord) {
      checkDecision(runId, record.decision)
      return db.transaction(async (tx) => {
        const [res] = await tx.update(s.vrPendingFills).set({ status: 'rejected' }).where(pendingWhere(runId, id))
        if (res.affectedRows === 0) return false
        await writeRecord(tx, record)
        return true
      })
    },
    async bringBack(row, readId) {
      return db.transaction(async (tx) => {
        const [id] = await insertRows(tx, [row])
        await getVisionRecordRepos(db).captureReadRepo.update(tx, readId, { disposition: 'row', pendingStrategy: 'vr', pendingId: id! })
        return id!
      })
    },
    async restore(runId, id) {
      const [res] = await db.update(s.vrPendingFills).set({ status: 'pending' })
        .where(and(eq(s.vrPendingFills.id, id), eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'rejected')))
      return res.affectedRows > 0
    },
    async listRejected(runId, sinceDate) {
      const where = and(eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'rejected'), ...(sinceDate === null ? [] : [or(gte(s.vrPendingFills.filledOn, sinceDate), gte(s.vrPendingFills.createdAt, `${sinceDate} 00:00:00`))]))
      return db.select().from(s.vrPendingFills).where(where).orderBy(desc(s.vrPendingFills.filledOn), desc(s.vrPendingFills.id)).limit(VR_REJECTED_LIMIT)
    },
    async countPending(runId) {
      const [r] = await db.select({ n: count() }).from(s.vrPendingFills)
        .where(and(eq(s.vrPendingFills.runId, runId), eq(s.vrPendingFills.status, 'pending')))
      return r?.n ?? 0
    },
    async hasPendingForCapture(captureId) { return hasPendingWithStatus(captureId, 'pending') },
    async hasAnyForCapture(captureId) { return hasPendingWithStatus(captureId) },
  } satisfies VrPendingRepo

  return { sharedRunRepo, vrRunRepo, vrCycleRepo, vrFillRepo, vrCashRepo, vrPendingRepo, ...getVrNoticeRepos(db), ...getVrShownRepos(db) }
}
