import { describe, test, expect, beforeAll } from 'bun:test'
import { emptyState, type RunState } from '@st/core'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import { eq } from 'drizzle-orm'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db pool and state write', () => {
  let repos: ReturnType<typeof getRepos>
  let db: Awaited<ReturnType<typeof getDb>>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const newRun = () => repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'PE', name: `pe-${Date.now()}`, poolCents: 1000, costPpm: 10 })

  const entry = (runId: number) => ({ runId, kind: 'adjust', amountCents: 500, ref: JSON.stringify({ bookedOn: '2026-02-09', reason: 'pool-edit', poolCents: 1500 }) })
  const poolEditRows = async (runId: number) => db.select().from(s.mrPoolEdits).where(eq(s.mrPoolEdits.runId, runId))

  test('saveStateWithPool stores the pool, the state, the pool-edit row and the ledger row together', async () => {
    const runId = await newRun()
    const state: RunState = { ...emptyState(2), cashCents: 1500 }
    await repos.bucketRepo.saveStateWithPool(runId, state, 1500, entry(runId))
    expect((await repos.runRepo.get(runId))!.poolCents).toBe(1500)
    expect((await repos.bucketRepo.loadState(runId)).cashCents).toBe(1500)
    expect((await poolEditRows(runId)).map((r) => r.poolCents)).toEqual([1500])
    const ledger = await repos.ledgerRepo.listForRun(runId)
    expect(ledger.map((l) => [l.kind, l.amountCents])).toEqual([['adjust', 500]])
  })

  test('a failing state write rolls the pool, the pool-edit row and the ledger row back', async () => {
    const runId = await newRun()
    // shares: null violates NOT NULL on mr_buckets.shares, after the pool update and the state_json update
    const bad = { ...emptyState(1), cashCents: 1500 } as RunState
    bad.buckets[0] = { index: 0, state: 'held', shares: null as unknown as number, buyPrice: 100n, buyFeeCents: 0, filledOn: '2026-02-09' }
    await expect(repos.bucketRepo.saveStateWithPool(runId, bad, 1500, entry(runId))).rejects.toThrow()
    expect((await repos.runRepo.get(runId))!.poolCents).toBe(1000)
    expect((await repos.bucketRepo.loadState(runId)).cashCents).toBe(1000)
    expect(await poolEditRows(runId)).toEqual([])
    expect(await repos.ledgerRepo.listForRun(runId)).toEqual([])
  })

  test('a failing ledger row rolls the pool, the state and the pool-edit row back', async () => {
    const runId = await newRun()
    const state: RunState = { ...emptyState(2), cashCents: 1500 }
    // a kind longer than the column
    await expect(repos.bucketRepo.saveStateWithPool(runId, state, 1500, { ...entry(runId), kind: 'x'.repeat(300) })).rejects.toThrow()
    expect((await repos.runRepo.get(runId))!.poolCents).toBe(1000)
    expect((await repos.bucketRepo.loadState(runId)).cashCents).toBe(1000)
    expect(await poolEditRows(runId)).toEqual([])
    expect(await repos.ledgerRepo.listForRun(runId)).toEqual([])
  })
})
