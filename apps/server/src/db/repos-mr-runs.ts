import type { RunState } from '@st/core'
import { eq, and, inArray, exists } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { isDuplicateKey } from './duplicate-key'
import { parseState, serializeState } from '../domain/mr/state-json'
import { MrNameTakenError, type NewLedgerEntry, type NewOrder, type NewRun, type RunRepo, type RunRow, type RunStatus } from '../domain/repo-types'

// Key order is the RunRow key order.
const runColumns = {
  id: s.strategyRuns.id, strategyKey: s.strategyRuns.strategyKey, ticker: s.strategyRuns.ticker, name: s.strategyRuns.name,
  poolCents: s.mrRuns.poolCents, costPpm: s.strategyRuns.costPpm,
  buyGapPpm: s.mrRuns.buyGapPpm, sellGapPpm: s.mrRuns.sellGapPpm, cutLossPpm: s.mrRuns.cutLossPpm,
  status: s.strategyRuns.status, pauseCause: s.strategyRuns.pauseCause, stateJson: s.mrRuns.stateJson, createdAt: s.strategyRuns.createdAt,
}

/** Writes a run's state (the JSON and the bucket rows) on a connection or inside a transaction. */
export async function saveStateWith(q: DbOrTx, runId: number, state: RunState) {
  await q.update(s.mrRuns).set({ stateJson: serializeState(state) }).where(eq(s.mrRuns.runId, runId))
  await q.delete(s.mrBuckets).where(eq(s.mrBuckets.runId, runId))
  if (state.buckets.length) {
    await q.insert(s.mrBuckets).values(state.buckets.map((b) => ({
      runId, idx: b.index, state: b.state, shares: b.shares,
      buyPriceMyriadths: b.state === 'empty' ? null : b.buyPrice,
      buyFeeCents: b.buyFeeCents, filledOn: b.state === 'empty' ? null : b.filledOn,
    })))
  }
}

export function getMrRunRepos(db: DbOrTx) {
  // A fresh builder per call; each chain calls .where/.orderBy at most once.
  const runs = () => db.select(runColumns).from(s.strategyRuns).innerJoin(s.mrRuns, eq(s.mrRuns.runId, s.strategyRuns.id))

  const hasMrRow = () => exists(db.select({ runId: s.mrRuns.runId }).from(s.mrRuns).where(eq(s.mrRuns.runId, s.strategyRuns.id)))

  const runRepo = {
    async list(): Promise<RunRow[]> { return runs().orderBy(s.strategyRuns.id) },
    async get(id: number): Promise<RunRow | null> {
      const rows = await runs().where(eq(s.strategyRuns.id, id))
      return rows[0] ?? null
    },
    async getMany(ids: number[]): Promise<RunRow[]> {
      if (ids.length === 0) return []
      return runs().where(inArray(s.strategyRuns.id, ids))
    },
    async create(input: NewRun): Promise<number> {
      const state = input.initialRunState ?? { buckets: [], cashCents: input.poolCents, closed: [], ages: {} }
      try {
        return await db.transaction(async (tx) => {
          const [res] = await tx.insert(s.strategyRuns).values({
            strategyKey: input.strategyKey, ticker: input.ticker, name: input.name, costPpm: input.costPpm,
          })
          const runId = res.insertId
          await tx.insert(s.mrRuns).values({
            runId, poolCents: input.poolCents,
            buyGapPpm: input.buyGapPpm ?? 0, sellGapPpm: input.sellGapPpm ?? 0,
            cutLossPpm: input.cutLossPpm ?? 0, stateJson: serializeState(state),
          })
          if (input.initialRunState) {
            await saveStateWith(tx, runId, input.initialRunState)
          }
          if (input.brokerAccountId !== undefined) await tx.insert(s.runBrokers).values({ runId, accountId: input.brokerAccountId })
          return runId
        })
      } catch (e) {
        if (isDuplicateKey(e, 'strategy_runs_name_unique')) throw new MrNameTakenError(input.name)
        throw e
      }
    },
    async updateStatus(id: number, status: RunStatus): Promise<void> {
      await db.update(s.strategyRuns).set({ status, pauseCause: null }).where(and(eq(s.strategyRuns.id, id), hasMrRow()))
    },
    async updateStatusMany(ids: number[], from: RunStatus[], to: RunStatus): Promise<number> {
      if (ids.length === 0 || from.length === 0) return 0
      const [res] = await db.update(s.strategyRuns).set({ status: to, pauseCause: null })
        .where(and(inArray(s.strategyRuns.id, ids), inArray(s.strategyRuns.status, from), hasMrRow()))
      return res.affectedRows
    },
    async updatePool(id: number, poolCents: number): Promise<void> {
      await db.update(s.mrRuns).set({ poolCents }).where(eq(s.mrRuns.runId, id))
    },
    async updateOrderShaping(id: number, v: { buyGapPpm: number; sellGapPpm: number; cutLossPpm: number }): Promise<void> {
      await db.update(s.mrRuns).set({ buyGapPpm: v.buyGapPpm, sellGapPpm: v.sellGapPpm, cutLossPpm: v.cutLossPpm }).where(eq(s.mrRuns.runId, id))
    },
  } satisfies RunRepo

  const bucketRepo = {
    async saveState(runId: number, state: RunState) {
      await db.transaction(async (tx) => saveStateWith(tx, runId, state))
    },
    async saveStateWithOrders(runId: number, state: RunState, orders: NewOrder[]) {
      await db.transaction(async (tx) => {
        if (orders.length) await tx.insert(s.mrOrders).values(orders)
        await saveStateWith(tx, runId, state)
      })
    },
    async saveStateWithPool(runId: number, state: RunState, poolCents: number, ledgerEntry: NewLedgerEntry) {
      await db.transaction(async (tx) => {
        await tx.update(s.mrRuns).set({ poolCents }).where(eq(s.mrRuns.runId, runId))
        await saveStateWith(tx, runId, state)
        await tx.insert(s.mrPoolEdits).values({ runId, poolCents })
        await tx.insert(s.mrLedger).values(ledgerEntry)
      })
    },
    async loadState(runId: number): Promise<RunState> {
      const rows = await db.select({ stateJson: s.mrRuns.stateJson }).from(s.mrRuns).where(eq(s.mrRuns.runId, runId))
      return parseState(rows[0].stateJson)
    },
  }

  return { runRepo, bucketRepo }
}
