import { test, expect, beforeAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { SplitEventRow } from '../src/domain/repo-types'
import { splitEventRepoCases } from './split-events-repo-cases'

describeIf('db integration: split events', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  splitEventRepoCases(async () => repos)

  const newRun = () => repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TQQQ', name: `se-db-${Math.floor(Math.random() * 1e12)}`, poolCents: 1000, costPpm: 0 })
  /** Runs `fn` while every status or cause write of the run is refused. */
  const refusingRunWrites = async (runId: number, fn: () => Promise<void>) => {
    const trigger = `refuse_run_write_${runId}`
    await db.execute(sql.raw(`CREATE TRIGGER ${trigger} BEFORE UPDATE ON strategy_runs FOR EACH ROW IF NEW.id = ${runId} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'refused'; END IF`))
    try {
      await fn()
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER ${trigger}`))
    }
  }

  test('a failing put leaves neither the row nor the cause', async () => {
    const runId = await newRun()
    await repos.runRepo.updateStatus(runId, 'paused')
    const row: SplitEventRow = {
      runId, effectiveOn: '2027-02-10', found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', openedAt: 1000, toldAt: 1000, askedAt: null,
      voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null,
    }
    await refusingRunWrites(runId, async () => { await expect(repos.splitEventRepo.put(row, 'split')).rejects.toThrow() })
    expect(await repos.splitEventRepo.listForRun(runId)).toEqual([])
    expect((await repos.runRepo.get(runId))!.pauseCause).toBeNull()
  })

  test('a pause that cannot be written leaves no event and the orders open', async () => {
    const runId = await newRun()
    await repos.orderRepo.insertMany([{ runId, tradeDate: '2027-02-10', kind: 'buy_loc', bucketIdx: 0, limitPrice: 612_000n, shares: 14, status: 'open' }])
    await refusingRunWrites(runId, async () => {
      await expect(repos.splitEventRepo.open({
        runId, effectiveOn: '2027-02-10', found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1000,
        voidMrDay: '2027-02-10',
      })).rejects.toThrow()
    })
    expect(await repos.splitEventRepo.listForRun(runId)).toEqual([])
    expect((await repos.orderRepo.listForRun(runId))[0]!.status).toBe('open')
  })

  test('two claims at once: one wins', async () => {
    const runId = await newRun()
    for (let i = 1; i <= 20; i++) {
      const day = `2027-03-${String(i).padStart(2, '0')}`
      const claims = await Promise.all([repos.splitEventRepo.claimPauseLine(runId, day), repos.splitEventRepo.claimPauseLine(runId, day)])
      expect(claims.filter((c) => c.claimed)).toHaveLength(1)
    }
  })
})
