import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import type { NewIbCycle, NewIbRun } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// The backfill is an unscoped UPDATE, so it runs on its own scratch database and never touches the tables other suites share in st_test.
describeIf('db migration 0042: the close date backfill', () => {
  const SCRATCH = `st_mig42_${Date.now().toString(36)}_${process.pid.toString(36)}`
  let repos: ReturnType<typeof getRepos>
  let db: Db
  let parent: Awaited<ReturnType<typeof getDb>> | undefined
  let scratch: Awaited<ReturnType<typeof getDb>> | undefined
  let created = false
  let backfill = ''

  beforeAll(async () => {
    if (!/^st_mig42_[a-z0-9]+_[a-z0-9]+$/.test(SCRATCH)) throw new Error(`unexpected scratch db name '${SCRATCH}'`)
    const url = new URL(process.env.TEST_DATABASE_URL!)
    parent = await getDb(url.toString())
    await parent.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    created = true
    url.pathname = `/${SCRATCH}`
    scratch = await getDb(url.toString())
    await applyMigrations(scratch)
    db = scratch
    repos = getRepos(scratch)
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const text = await Bun.file(`${dir}0042_ib_closed_on.sql`).text()
    backfill = text.split('--> statement-breakpoint')[1]!.trim()
  })

  afterAll(async () => {
    try {
      if (created) await parent!.$client.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
    } finally {
      await scratch?.$client.end()
      await parent?.$client.end()
    }
  })

  let seq = 0
  const newIb = (startDate: string): NewIbRun => ({
    ticker: 'M42', name: `ib-${seq++}`, costPpm: 25, startDate,
    splits: 30, poolCents: 2_000_000, volatilityPpm: 180_000, compounding: true, takeProfitPpm: 120_000, takeProfitType: 'loc',
    acceptancePpm: 250_000, firstBigPpm: 90_000, midBigPpm: 140_000, ladderCoverPpm: 280_000, ladderMaxRows: 25,
  })
  const cycle = (runId: number, n: number, startDate: string): NewIbCycle =>
    ({ runId, seq: n, startDate, poolCents: 1_500_000, surplusCents: 0, splits: 20, volatilityPpm: 100_000, costPpm: 7, openFillId: 0 })
  const log = (runId: number, tradeDate: string, kind: 'morning' | 'resend' | 'paused') =>
    repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
  const closedOnOf = async (id: number) => {
    const [rows] = (await db.execute(sql`SELECT closed_on FROM ib_runs WHERE run_id = ${id}`)) as unknown as [{ closed_on: string | Date | null }[], unknown]
    const v = rows[0]!.closed_on
    return v instanceof Date ? v.toISOString().slice(0, 10) : v
  }
  const rerun = async () => {
    await db.execute(sql`UPDATE ib_runs SET closed_on = NULL`)
    await db.execute(sql.raw(backfill))
  }

  test('the backfill: the greatest of the latest cycle start, the last morning or resend row and the last fill; paused rows ignored', async () => {
    const a = await repos.ibRunRepo.create(newIb('2026-11-02'))
    await repos.ibCycleRepo.open(cycle(a, 2, '2026-11-06'))
    await repos.ibFillRepo.insert({ runId: a, side: 'buy', shares: 1, price: 1_000_000n, fee: 0, filledOn: '2026-11-05', source: 'manual', orderKind: null, orderPrice: null })
    await log(a, '2026-11-09', 'morning')
    await log(a, '2026-11-10', 'resend')
    await log(a, '2026-11-12', 'paused')
    await repos.ibRunRepo.updateStatus(a, 'closed', null)
    await rerun()
    expect(await closedOnOf(a)).toBe('2026-11-10')
  })

  test('a closed run with nothing but its start gets its start; an active and a paused run keep null; a VR run is untouched', async () => {
    const b = await repos.ibRunRepo.create(newIb('2026-11-02'))
    await repos.ibRunRepo.updateStatus(b, 'closed', null)
    const active = await repos.ibRunRepo.create(newIb('2026-11-03'))
    const paused = await repos.ibRunRepo.create(newIb('2026-11-04'))
    await repos.ibRunRepo.updateStatus(paused, 'paused', null)
    await db.execute(sql`INSERT INTO strategy_runs (strategy_key, ticker, name, cost_ppm, status) VALUES ('value-rebalancing', 'VR42', 'vr-42', 0, 'closed')`)
    await rerun()
    expect(await closedOnOf(b)).toBe('2026-11-02')
    expect(await closedOnOf(active)).toBeNull()
    expect(await closedOnOf(paused)).toBeNull()
    const [rows] = (await db.execute(sql`SELECT COUNT(*) AS n FROM ib_runs i JOIN strategy_runs s ON s.id = i.run_id WHERE s.name = 'vr-42'`)) as unknown as [{ n: number }[], unknown]
    expect(Number(rows[0]!.n)).toBe(0)
  })
})
