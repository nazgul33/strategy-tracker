import { and, eq, gte, inArray, max } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type {
  CaptureReadPatch, CaptureReadRepo, CaptureReadRow, NewCaptureRead, NewVisionCall, NewVisionDecision, PendingStrategy, ReadCites,
  RecordTx, VisionCallRepo, VisionDecisionRepo, VisionDecisionRow,
} from '../domain/vision-records-types'

/** What the `cites` column holds: the prices as decimal strings, because JSON has no bigint. */
type StoredCites = { kind: string; id: number | null; day: string | null; shares: number | null; price: string | null; orderPrice: string | null }

const encodeCites = (c: ReadCites | null): StoredCites | null => c === null ? null
  : { kind: c.kind, id: c.id, day: c.day, shares: c.shares, price: c.price === null ? null : String(c.price), orderPrice: c.orderPrice === null ? null : String(c.orderPrice) }
const decodeCites = (v: unknown): ReadCites | null => {
  if (v === null || v === undefined) return null
  const c = v as StoredCites
  return { kind: c.kind, id: c.id, day: c.day, shares: c.shares, price: c.price === null ? null : BigInt(c.price), orderPrice: c.orderPrice === null ? null : BigInt(c.orderPrice) }
}

export const readFromRow = (r: typeof s.captureReads.$inferSelect): CaptureReadRow => ({
  id: r.id, visionCallId: r.visionCallId, captureId: r.captureId, position: r.position, side: r.side, ticker: r.ticker, shares: r.shares, price: r.price,
  fee: r.fee, filledOn: r.filledOn, orderType: r.orderType, orderPrice: r.orderPrice, orderPriceRead: r.orderPriceRead, orderedShares: r.orderedShares,
  orderTime: r.orderTime, disposition: r.disposition, pendingStrategy: r.pendingStrategy, pendingId: r.pendingId, correctionId: r.correctionId,
  cites: decodeCites(r.cites), setAsideUntil: r.setAsideUntil, legacy: r.legacy, sampleExpected: r.sampleExpected, createdAt: r.createdAt,
})

const readValues = (r: NewCaptureRead): typeof s.captureReads.$inferInsert => ({
  visionCallId: r.visionCallId, captureId: r.captureId, position: r.position, side: r.side, ticker: r.ticker, shares: r.shares, price: r.price,
  fee: r.fee, filledOn: r.filledOn, orderType: r.orderType, orderPrice: r.orderPrice, orderPriceRead: r.orderPriceRead, orderedShares: r.orderedShares,
  orderTime: r.orderTime, disposition: r.disposition, pendingStrategy: r.pendingStrategy, pendingId: r.pendingId, correctionId: r.correctionId,
  cites: encodeCites(r.cites), setAsideUntil: r.setAsideUntil, legacy: r.legacy ?? false,
})

export const decisionFromRow = (r: typeof s.visionReviews.$inferSelect): VisionDecisionRow => ({
  id: r.id, readId: r.readId, captureId: r.captureId, runId: r.runId, outcome: r.outcome, feeOverridden: r.feeOverridden, decidedAt: r.decidedAt,
  // A confirmed row from old data may lack a fee (read as 0, as the boot repair booked it); one lacking any other value has no final to show.
  final: r.outcome === 'rejected' || r.finalSide === null || r.finalShares === null || r.finalPrice === null || r.finalFilledOn === null ? null
    : { side: r.finalSide, shares: r.finalShares, price: r.finalPrice, filledOn: r.finalFilledOn, fee: r.finalFee ?? 0, orderPrice: r.finalOrderPrice },
})

/** One statement each: the new ids are read back in the order given. */
async function insertReads(tx: DbOrTx, reads: NewCaptureRead[]): Promise<number[]> {
  const ids: number[] = []
  for (const r of reads) {
    const [res] = await tx.insert(s.captureReads).values(readValues(r))
    ids.push(res.insertId)
  }
  return ids
}

/** One decision row: a statement of the caller's transaction (`freezeDecision` and the decisions of a correction write through it). */
export async function insertDecision(tx: RecordTx, d: NewVisionDecision): Promise<number> {
  const [res] = await tx.insert(s.visionReviews).values({
    readId: d.readId, captureId: d.captureId, runId: d.runId, outcome: d.outcome,
    finalSide: d.final?.side ?? null, finalShares: d.final?.shares ?? null, finalPrice: d.final?.price ?? null, finalFilledOn: d.final?.filledOn ?? null,
    finalFee: d.final?.fee ?? null, finalOrderPrice: d.final?.orderPrice ?? null, feeOverridden: d.feeOverridden,
  })
  return res.insertId
}

export function getVisionRecordRepos(db: DbOrTx) {
  async function insertCall(q: DbOrTx, c: NewVisionCall): Promise<number> {
    const [res] = await q.insert(s.visionCalls).values({
      source: c.source, purpose: c.purpose, strategy: c.strategy, runId: c.runId, model: c.model, promptVersion: c.promptVersion, outcome: c.outcome,
      detail: c.detail, fills: c.fills, invalid: c.invalid ?? 0, ms: c.ms, imageHash: c.imageHash,
    })
    return res.insertId
  }
  const visionCallRepo: VisionCallRepo = {
    insert(a: RecordTx | NewVisionCall, b?: NewVisionCall): Promise<number> {
      return b === undefined ? insertCall(db, a as NewVisionCall) : insertCall(a as RecordTx, b)
    },
    async get(id) {
      const [row] = await db.select().from(s.visionCalls).where(eq(s.visionCalls.id, id))
      return row === undefined ? null : row
    },
  }

  const captureReadRepo: CaptureReadRepo = {
    async insertMany(a: RecordTx | NewCaptureRead[], b?: NewCaptureRead[]) {
      if (b === undefined) return db.transaction((tx) => insertReads(tx, a as NewCaptureRead[]))
      return insertReads(a as RecordTx, b)
    },
    async get(id) {
      const [row] = await db.select().from(s.captureReads).where(eq(s.captureReads.id, id))
      return row === undefined ? null : readFromRow(row)
    },
    async forPending(strategy: PendingStrategy, ids) {
      if (ids.length === 0) return new Map()
      const rows = await db.select().from(s.captureReads)
        .where(and(eq(s.captureReads.pendingStrategy, strategy), inArray(s.captureReads.pendingId, ids)))
      return new Map(rows.map((r) => [r.pendingId!, readFromRow(r)]))
    },
    async listForCaptures(ids) {
      if (ids.length === 0) return []
      const rows = await db.select().from(s.captureReads).where(inArray(s.captureReads.captureId, ids)).orderBy(s.captureReads.id)
      return rows.map(readFromRow)
    },
    async listForCall(visionCallId) {
      const rows = await db.select().from(s.captureReads).where(eq(s.captureReads.visionCallId, visionCallId)).orderBy(s.captureReads.id)
      return rows.map(readFromRow)
    },
    async listSetAside(runId, today) {
      const rows = await db.select({ read: s.captureReads }).from(s.captureReads)
        .innerJoin(s.captures, eq(s.captures.id, s.captureReads.captureId))
        .where(and(eq(s.captures.runId, runId), eq(s.captureReads.disposition, 'set-aside'), gte(s.captureReads.setAsideUntil, today)))
        .orderBy(s.captureReads.id)
      if (rows.length === 0) return []
      // A capture read again lists only the reads of its newest call.
      const newest = await db.select({ captureId: s.captureReads.captureId, callId: max(s.captureReads.visionCallId) }).from(s.captureReads)
        .where(inArray(s.captureReads.captureId, [...new Set(rows.map((r) => r.read.captureId!))])).groupBy(s.captureReads.captureId)
      const newestCall = new Map(newest.map((n) => [n.captureId, n.callId]))
      return rows.filter((r) => newestCall.get(r.read.captureId) === r.read.visionCallId).map((r) => readFromRow(r.read))
    },
    async hasListedSetAside(captureId, today) {
      const [newest] = await db.select({ callId: max(s.captureReads.visionCallId) }).from(s.captureReads).where(eq(s.captureReads.captureId, captureId))
      if (newest?.callId == null) return false
      const rows = await db.select({ id: s.captureReads.id }).from(s.captureReads)
        .where(and(eq(s.captureReads.captureId, captureId), eq(s.captureReads.visionCallId, newest.callId), eq(s.captureReads.disposition, 'set-aside'), gte(s.captureReads.setAsideUntil, today)))
        .limit(1)
      return rows.length > 0
    },
    async forCorrection(correctionId) {
      const rows = await db.select().from(s.captureReads).where(eq(s.captureReads.correctionId, correctionId)).orderBy(s.captureReads.id)
      return rows.map(readFromRow)
    },
    async update(tx, id, patch: CaptureReadPatch) {
      const set: Partial<typeof s.captureReads.$inferInsert> = {}
      if (patch.captureId !== undefined) set.captureId = patch.captureId
      if (patch.disposition !== undefined) set.disposition = patch.disposition
      if (patch.pendingStrategy !== undefined) set.pendingStrategy = patch.pendingStrategy
      if (patch.pendingId !== undefined) set.pendingId = patch.pendingId
      if (patch.correctionId !== undefined) set.correctionId = patch.correctionId
      if (patch.cites !== undefined) set.cites = encodeCites(patch.cites)
      if (patch.setAsideUntil !== undefined) set.setAsideUntil = patch.setAsideUntil
      if (patch.sampleExpected !== undefined) set.sampleExpected = patch.sampleExpected
      if (Object.keys(set).length === 0) return
      await tx.update(s.captureReads).set(set).where(eq(s.captureReads.id, id))
    },
  }

  const visionDecisionRepo: VisionDecisionRepo = {
    insert: (tx, d: NewVisionDecision) => insertDecision(tx, d),
    async latestForReads(ids) {
      if (ids.length === 0) return new Map()
      const rows = await db.select().from(s.visionReviews).where(inArray(s.visionReviews.readId, ids)).orderBy(s.visionReviews.id)
      // Ascending id: a later decision of the same read replaces the earlier one.
      return new Map(rows.map((r) => [r.readId, decisionFromRow(r)]))
    },
  }

  return { visionCallRepo, captureReadRepo, visionDecisionRepo }
}
