import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { ISODate } from '@st/core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { isDuplicateKey } from './duplicate-key'
import type { RunPauseCause, SplitEventClose, SplitEventRepo, SplitEventRow, SplitEventWrite } from '../domain/run-split-types'
import type { JumpSeen } from '../domain/split-jump'

const e = s.runSplitEvents
const runs = s.strategyRuns
const holds = s.ibHolds

const ofDay = (runId: number, effectiveOn: ISODate) => and(eq(e.runId, runId), eq(e.effectiveOn, effectiveOn))
const openHoldsOf = (runId: number) => and(eq(holds.runId, runId), isNull(holds.toDate))

const seenOf = (json: string): JumpSeen => {
  const seen = JSON.parse(json)
  return { ...seen, before: BigInt(seen.before), after: BigInt(seen.after) }
}
const rowOf = ({ seenJson, voidedJson, ...row }: typeof e.$inferSelect): SplitEventRow => ({
  ...row, seen: seenJson === null ? null : seenOf(seenJson), voidedIds: voidedJson === null ? [] : JSON.parse(voidedJson),
})
const valuesOf = ({ seen, voidedIds, ...row }: SplitEventRow) => ({
  ...row,
  seenJson: seen === null ? null : JSON.stringify(seen, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  voidedJson: voidedIds.length === 0 ? null : JSON.stringify(voidedIds),
})

/**
 * Every transaction that writes an event takes the run's row first, and before its first plain read: the writers of one run then queue on it, lock in
 * one order, and read what the one before wrote.
 */
export async function lockRun(tx: DbOrTx, runId: number): Promise<void> {
  await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, runId)).for('update')
}

/**
 * The event of the day, locked; null when there is none. A locking read of a row that is not there holds the gap around it, and two runs that hold it
 * and then insert wait for each other: so a row is locked only once a plain read has seen it.
 */
async function lockedEvent(tx: DbOrTx, runId: number, day: ISODate): Promise<SplitEventRow | null> {
  const seen = await tx.select({ runId: e.runId }).from(e).where(ofDay(runId, day))
  if (seen.length === 0) return null
  const [row] = await tx.select().from(e).where(ofDay(runId, day)).for('update')
  return row === undefined ? null : rowOf(row)
}

/**
 * Moves the open event of `from` to `to`. A row at `to` is replaced. The voided ids of an open one join the moved row's, so they stay listed; and a
 * moved row without a ratio takes that one's ratio, with whether it was asked.
 */
async function moveEvent(tx: DbOrTx, runId: number, from: ISODate, to: ISODate): Promise<void> {
  const moving = await lockedEvent(tx, runId, from)
  if (moving === null || moving.closedAt !== null) return
  const there = await lockedEvent(tx, runId, to)
  if (there !== null) await tx.delete(e).where(ofDay(runId, to))
  const open = there?.closedAt === null ? there : null
  const voidedIds = open === null ? moving.voidedIds : [...moving.voidedIds, ...open.voidedIds]
  const known = moving.numerator === null && open !== null && open.numerator !== null
    ? { numerator: open.numerator, denominator: open.denominator, askedAt: open.askedAt } : {}
  await tx.update(e).set(valuesOf({ ...moving, ...known, effectiveOn: to, voidedIds })).where(ofDay(runId, from))
}

/** Cancels the run's open mean reversion orders of the day with the reason `split`; their ids. */
async function voidMrRows(tx: DbOrTx, runId: number, day: ISODate): Promise<number[]> {
  const o = s.mrOrders
  const ids = (await tx.select({ id: o.id }).from(o).where(and(eq(o.runId, runId), eq(o.tradeDate, day), eq(o.status, 'open'))).for('update')).map((r) => r.id)
  if (ids.length > 0) await tx.update(o).set({ status: 'cancelled', cancelReason: 'split' }).where(inArray(o.id, ids))
  return ids
}

async function writeIbHold(tx: DbOrTx, runId: number, hold: NonNullable<SplitEventWrite['ibHold']>): Promise<void> {
  if (hold === 'to-owner') {
    const own = await tx.select({ id: holds.id }).from(holds).where(and(openHoldsOf(runId), eq(holds.reason, 'owner'))).limit(1)
    // His own hold already has these days: the suspicion ends, covering none, and no second hold of his opens.
    await tx.update(holds).set(own.length > 0 ? { toDate: sql`${holds.fromDate}` } : { reason: 'owner', splitTrigger: null, priceBefore: null, priceAfter: null })
      .where(and(openHoldsOf(runId), eq(holds.reason, 'split-suspected')))
    return
  }
  const { from, as } = hold
  await tx.insert(holds).values({ runId, fromDate: from, toDate: null, ...(as === 'owner' ? { reason: 'owner' } : { reason: 'split-suspected', ...as }) })
}

/** The one writer of a finding (`SplitEventRepo.open`); call inside a transaction. */
export async function writeEventWith(tx: DbOrTx, w: SplitEventWrite): Promise<SplitEventRow> {
  const { runId, effectiveOn } = w
  await lockRun(tx, runId)
  if (w.movesFrom !== undefined && w.movesFrom !== effectiveOn) await moveEvent(tx, runId, w.movesFrom, effectiveOn)
  const stored = await lockedEvent(tx, runId, effectiveOn)
  const voided = w.voidMrDay === undefined ? [] : await voidMrRows(tx, runId, w.voidMrDay)
  // A finding never weakens the stored one: without a ratio it leaves the stored ratio.
  const { numerator, denominator } = w.numerator === null && stored !== null ? stored : w
  const finding = { found: w.found, numerator, denominator, seen: w.seen }
  // A question already asked stands, unless the ratio is not the one it was asked with.
  const row: SplitEventRow = stored !== null && stored.closedAt === null
    ? {
        ...stored, ...finding, voidedIds: [...stored.voidedIds, ...voided],
        askedAt: numerator === stored.numerator && denominator === stored.denominator ? stored.askedAt : null,
      }
    : {
        runId, effectiveOn, ...finding, was: w.was, openedAt: w.at, toldAt: null, askedAt: null, voidedIds: voided, ordersWait: false,
        hadFills: w.hadFills, closedAt: null, closedBy: null,
      }
  // A row that the plain read did not see is inserted, never written over: a caller's transaction with an older snapshot fails here.
  if (stored === null) await tx.insert(e).values(valuesOf(row))
  else await tx.update(e).set(valuesOf(row)).where(ofDay(runId, effectiveOn))
  const [res] = await tx.update(runs).set({ status: 'paused', pauseCause: 'split' }).where(and(eq(runs.id, runId), eq(runs.status, 'active')))
  // Paused now: what he was told or asked of the event no longer says it, and the pause and that mark must never disagree.
  if (res.affectedRows > 0 && row.toldAt !== null) {
    Object.assign(row, { toldAt: null, askedAt: null })
    await tx.update(e).set({ toldAt: null, askedAt: null }).where(ofDay(runId, effectiveOn))
  }
  if (w.ibHold !== undefined) await writeIbHold(tx, runId, w.ibHold)
  // Only an IB run has the row: its hold reason stays in step with the pause and the hold.
  if (w.ibHold === 'to-owner' || res.affectedRows > 0) {
    await tx.update(s.ibRuns).set({ holdReason: w.ibHold === 'to-owner' ? null : 'split-suspected' }).where(eq(s.ibRuns.runId, runId))
  }
  return row
}

/** The one writer of a close (`SplitEventRepo.close`); call inside a transaction. */
export async function closeEventWith(tx: DbOrTx, runId: number, effectiveOn: ISODate, c: SplitEventClose): Promise<boolean> {
  await lockRun(tx, runId)
  if ((await lockedEvent(tx, runId, effectiveOn)) === null) return false
  await tx.update(e).set({
    closedAt: c.at, closedBy: c.closedBy, ...(c.found === undefined ? {} : { found: c.found }),
    ...(c.numerator == null ? {} : { numerator: c.numerator, denominator: c.denominator }),
  }).where(ofDay(runId, effectiveOn))
  if (c.activate) {
    const [run] = await tx.update(runs).set({ status: 'active', pauseCause: null })
      .where(and(eq(runs.id, runId), eq(runs.status, 'paused'), eq(runs.pauseCause, 'split')))
    if (run.affectedRows > 0) await tx.update(s.ibRuns).set({ holdReason: null }).where(eq(s.ibRuns.runId, runId))
  }
  if (c.ibHoldEndsOn !== undefined) await tx.update(holds).set({ toDate: c.ibHoldEndsOn }).where(openHoldsOf(runId))
  return true
}

export function getSplitEventRepos(db: DbOrTx) {
  const splitEventRepo = {
    async listForRun(runId) {
      return (await db.select().from(e).where(eq(e.runId, runId)).orderBy(asc(e.effectiveOn))).map(rowOf)
    },
    async listOpen() {
      return (await db.select().from(e).where(isNull(e.closedAt)).orderBy(asc(e.runId), asc(e.effectiveOn))).map(rowOf)
    },
    async open(w) {
      return db.transaction((tx) => writeEventWith(tx, w))
    },
    async close(runId, effectiveOn, c) {
      return db.transaction((tx) => closeEventWith(tx, runId, effectiveOn, c))
    },
    async setTold(runId, effectiveOn, at) {
      await db.update(e).set({ toldAt: at }).where(ofDay(runId, effectiveOn))
    },
    async setAsked(runId, effectiveOn, at) {
      await db.update(e).set({ askedAt: at }).where(ofDay(runId, effectiveOn))
    },
    async setOrdersWait(runId, effectiveOn, wait) {
      await db.update(e).set({ ordersWait: wait }).where(ofDay(runId, effectiveOn))
    },
    async put(row: SplitEventRow, cause?: RunPauseCause) {
      try {
        await db.transaction(async (tx) => {
          await lockRun(tx, row.runId)
          await tx.insert(e).values(valuesOf(row))
          if (cause !== undefined) await tx.update(runs).set({ pauseCause: cause }).where(and(eq(runs.id, row.runId), eq(runs.status, 'paused')))
        })
        return true
      } catch (err) {
        if (isDuplicateKey(err)) return false
        throw err
      }
    },
    async claimPauseLine(runId, day) {
      return db.transaction(async (tx) => {
        const [run] = await tx.select({ before: runs.pauseLineOn }).from(runs).where(eq(runs.id, runId)).for('update')
        if (run === undefined || run.before === day) return { claimed: false, before: run?.before ?? null }
        await tx.update(runs).set({ pauseLineOn: day }).where(eq(runs.id, runId))
        return { claimed: true, before: run.before }
      })
    },
    async restorePauseLine(runId, day, before) {
      await db.update(runs).set({ pauseLineOn: before }).where(and(eq(runs.id, runId), eq(runs.pauseLineOn, day)))
    },
  } satisfies SplitEventRepo

  return { splitEventRepo }
}
