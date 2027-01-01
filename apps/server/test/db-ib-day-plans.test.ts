import { test, expect, beforeAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewIbDayLog, NewIbDayPart } from '../src/domain/ib/repo-types'
import { dayPlanRepoCases, type CancelWrite } from './ib-day-plan-repo-cases'

/** The statement of each write of a cancel with the owner's pause, for a trigger that refuses it. */
const REFUSED: Record<CancelWrite, { on: string; and?: string }> = {
  // the second statement of the status write, so that the first is there to be rolled back
  status: { on: 'UPDATE ON ib_runs' },
  'owner hold': { on: 'INSERT ON ib_holds', and: "NEW.reason = 'owner'" },
  mark: { on: 'INSERT ON ib_day_cancels' },
  row: { on: 'INSERT ON ib_day_logs', and: "NEW.kind = 'cancelled'" },
  'day hold': { on: 'INSERT ON ib_holds', and: "NEW.reason = 'no-data'" },
}

describeIf('db integration: ib day plan', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const newRunId = () => Math.floor(Math.random() * 1_000_000_000) + 1
  const day = (runId: number, tradeDate: string) => {
    const parts: NewIbDayPart[] = (['limit', 'close'] as const).map((part) => ({
      runId, tradeDate, part, cycleSeq: 1, ordersJson: '[]', price: null, stateJson: '{}', explainJson: '[]', engineVersion: 6, fixedAt: 1_796_722_200,
    }))
    const log: NewIbDayLog = { runId, tradeDate, kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 6 }
    return { parts, log }
  }

  const breakWrite = async (write: CancelWrite, runId: number) => {
    const { on, and } = REFUSED[write]
    const trigger = `refuse_cancel_write_${runId}`
    const when = [`NEW.run_id = ${runId}`, ...(and === undefined ? [] : [and])].join(' AND ')
    await db.execute(sql.raw(`CREATE TRIGGER ${trigger} BEFORE ${on} FOR EACH ROW IF ${when} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'refused: ${write}'; END IF`))
    return async () => { await db.execute(sql.raw(`DROP TRIGGER ${trigger}`)) }
  }

  const voidLive = async (runId: number, tradeDate: string) => {
    await db.execute(sql`UPDATE ib_day_plans SET voided = 99 WHERE run_id = ${runId} AND trade_date = ${tradeDate} AND voided = 0`)
  }

  dayPlanRepoCases(async () => ({ repos, runId: newRunId(), breakWrite, voidLive }))

  test('two fixes at once write one day', async () => {
    const runId = newRunId()
    for (let i = 1; i <= 20; i++) {
      const tradeDate = `2026-11-${String(i).padStart(2, '0')}`
      const { parts, log } = day(runId, tradeDate)
      const ids = await Promise.all([repos.ibDayPlanRepo.fix(parts, log), repos.ibDayPlanRepo.fix(parts, log)])
      expect(ids.filter((id) => id === null)).toHaveLength(1)
      expect(await repos.ibDayPlanRepo.forDates(runId, [tradeDate])).toHaveLength(2)
      expect(await repos.ibDayLogRepo.listForDate(runId, tradeDate)).toHaveLength(1)
    }
  })

  test('a write that fails leaves nothing', async () => {
    const runId = newRunId()
    const { parts, log } = day(runId, '2026-12-08')
    await expect(repos.ibDayPlanRepo.fix(parts, { ...log, kind: 'nope' as 'morning' })).rejects.toThrow()
    expect(await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08')).toEqual([])
  })
})
