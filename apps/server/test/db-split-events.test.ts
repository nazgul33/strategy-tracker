import { test, expect, beforeAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { SplitEventRow, SplitEventWrite } from '../src/domain/repo-types'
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

  const PAIRS = 50
  const DAY = '2027-02-10'
  const finding = (runId: number): SplitEventWrite =>
    ({ runId, effectiveOn: DAY, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1000, voidMrDay: DAY })
  /** What each write needs to be there before it, and the write itself. */
  const WRITES: Record<string, (runId: number) => Promise<() => Promise<unknown>>> = {
    'open their first events': async (runId) => () => repos.splitEventRepo.open(finding(runId)),
    'open their first events inside a caller\'s transaction': async (runId) => () => db.transaction(async (tx) => {
      const inTx = getRepos(tx)
      await inTx.runRepo.get(runId)
      return inTx.splitEventRepo.open(finding(runId))
    }),
    'move their events to another day': async (runId) => {
      await repos.splitEventRepo.open({ ...finding(runId), effectiveOn: '2027-02-09' })
      return () => repos.splitEventRepo.open({ ...finding(runId), movesFrom: '2027-02-09' })
    },
    'take an answer back': async (runId) => {
      const id = await repos.runSplitRepo.insert({
        runId, ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1, kind: 'none', sharesAfter: null, cashInLieuCents: 0, sharesBefore: 30, stateBefore: null,
      })
      return () => repos.runSplitRepo.remove(runId, id, finding(runId))
    },
  }

  test.each(Object.keys(WRITES))('two runs %s at once, and neither write is lost', async (name) => {
    const lost: string[] = []
    const active: number[] = []
    for (let i = 0; i < PAIRS; i++) {
      const runIds = [await newRun(), await newRun()]
      const writes = [await WRITES[name]!(runIds[0]!), await WRITES[name]!(runIds[1]!)]
      for (const res of await Promise.allSettled(writes.map((write) => write()))) {
        if (res.status === 'rejected') lost.push(String((res.reason as { cause?: unknown }).cause ?? res.reason))
      }
      for (const runId of runIds) if ((await repos.runRepo.get(runId))!.status !== 'paused') active.push(runId)
    }
    // the lost writes, the runs left active, and the first error
    expect([lost.length, active.length, lost[0] ?? '']).toEqual([0, 0, ''])
  }, 60_000)

  test('a transaction that read before another write of the day fails, and writes nothing over it', async () => {
    const runId = await newRun()
    await expect(db.transaction(async (tx) => {
      const inTx = getRepos(tx).splitEventRepo
      expect(await inTx.listForRun(runId)).toEqual([])
      await repos.splitEventRepo.open(finding(runId))
      await repos.splitEventRepo.setTold(runId, DAY, 1500)
      await inTx.open({ ...finding(runId), at: 2000 })
    })).rejects.toThrow()
    expect(await repos.splitEventRepo.listForRun(runId)).toMatchObject([{ openedAt: 1000, toldAt: 1500 }])
  })
})

