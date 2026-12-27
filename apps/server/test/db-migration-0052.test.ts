import { test, expect, beforeAll, afterAll } from 'bun:test'
import { describeIf } from './db-gate'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import { getDb } from '../src/db/client'


// The move is run against a database that is one step behind, so it has its own scratch database and never touches the tables other suites share in st_test.
describeIf('db migration 0052: shared vision calls, reads and decisions', () => {
  const SCRATCH = `st_mig52_${Date.now().toString(36)}_${process.pid.toString(36)}`
  let parent: Awaited<ReturnType<typeof getDb>> | undefined
  let scratch: Awaited<ReturnType<typeof getDb>> | undefined
  let created = false
  let before = ''
  let journalPath = ''
  let journal: { entries: { tag: string }[] } = { entries: [] }
  let all: { tag: string }[] = []

  const ids: Record<string, number> = {}
  const insert = async (key: string, query: ReturnType<typeof sql>) => {
    const [res] = (await scratch!.execute(query)) as unknown as [{ insertId: number }, unknown]
    ids[key] = res.insertId
  }

  beforeAll(async () => {
    if (!/^st_mig52_[a-z0-9]+_[a-z0-9]+$/.test(SCRATCH)) throw new Error(`unexpected scratch db name '${SCRATCH}'`)
    const url = new URL(process.env.TEST_DATABASE_URL!)
    parent = await getDb(url.toString())
    await parent.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    created = true
    url.pathname = `/${SCRATCH}`
    scratch = await getDb(url.toString())
    // A copy of the migrations folder whose journal stops before 0052 (a later migration may not stay in it: the migrator skips a step older than the newest one applied).
    const src = path.resolve(process.cwd(), 'apps/server/db/migrations')
    before = await mkdtemp(path.join(tmpdir(), 'st-mig52-'))
    await cp(src, before, { recursive: true })
    journalPath = path.join(before, 'meta/_journal.json')
    journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] }
    all = journal.entries
    journal.entries = all.filter((e) => Number(e.tag.slice(0, 4)) < 52)
    await writeFile(journalPath, JSON.stringify(journal))
    await migrate(scratch, { migrationsFolder: before })

    await insert('mrRun', sql`INSERT INTO strategy_runs (strategy_key, ticker, name, cost_ppm) VALUES ('mean-reversion', 'TQQQ', 'mr-run', 25)`)
    await insert('ibRun', sql`INSERT INTO strategy_runs (strategy_key, ticker, name, cost_ppm) VALUES ('infinite-buying', 'SOXL', 'ib-run', 25)`)
    await insert('vrRun', sql`INSERT INTO strategy_runs (strategy_key, ticker, name, cost_ppm) VALUES ('value-rebalancing', 'QLD', 'vr-run', 25)`)
    const cap = (key: string, run: string, hash: string, at: string) =>
      insert(key, sql`INSERT INTO captures (run_id, image_hash, status, created_at) VALUES (${ids[run]}, ${hash}, 'parsed', ${at})`)
    await cap('mrCap', 'mrRun', 'hash-mr', '2026-11-03 14:00:00')
    await cap('mrOldCap', 'mrRun', 'hash-mr-old', '2026-10-01 14:00:00')
    await cap('ibCap', 'ibRun', 'hash-ib', '2026-11-04 14:00:00')
    await cap('vrCap', 'vrRun', 'hash-vr', '2026-11-05 14:00:00')
    await cap('emptyCap', 'vrRun', 'hash-empty', '2026-11-06 14:00:00')

    // MR: a read with every value and an order, one with no date and no fee read, and one from before read values existed.
    await insert('mr1', sql`INSERT INTO mr_pending_fills (run_id, capture_id, side, ticker, shares, price, fee, filled_on, status, detected_side, detected_shares, detected_price, detected_filled_on, detected_fee, detected_order_type, detected_order_price, detected_ordered_shares, detected_order_time, detected_at, fee_override, created_at)
      VALUES (${ids.mrRun}, ${ids.mrCap}, 'buy', 'TQQQ', 4, 452000, 9, '2026-11-03', 'confirmed', 'buy', 3, 451500, '2026-11-03', 7, 'LOC', 451000, 3, '09:31:02', '2026-11-03 00:00:00', 'set', '2026-11-03 14:00:01')`)
    await insert('mr2', sql`INSERT INTO mr_pending_fills (run_id, capture_id, side, ticker, shares, price, fee, filled_on, status, detected_side, detected_shares, detected_price, detected_filled_on, detected_fee, detected_order_price, detected_at, created_at)
      VALUES (${ids.mrRun}, ${ids.mrCap}, 'sell', 'TQQQ', 2, 500000, NULL, '2026-11-03', 'rejected', 'sell', 2, 500000, NULL, NULL, 0, '2026-11-03 00:00:00', '2026-11-03 14:00:02')`)
    await insert('mrOld', sql`INSERT INTO mr_pending_fills (run_id, capture_id, side, ticker, shares, price, fee, filled_on, status, created_at)
      VALUES (${ids.mrRun}, ${ids.mrOldCap}, 'buy', 'TQQQ', 1, 400000, 5, '2026-10-01', 'confirmed', '2026-10-01 14:00:01')`)
    // IB: a dated read and an undated one (the intake day sits in detected_filled_on).
    await insert('ib1', sql`INSERT INTO ib_pending_fills (run_id, capture_id, side, shares, price, fee, filled_on, date_read, order_price, status, detected_side, detected_shares, detected_price, detected_fee, detected_filled_on, detected_at, created_at)
      VALUES (${ids.ibRun}, ${ids.ibCap}, 'buy', 5, 300000, 4, '2026-11-04', 1, 299000, 'confirmed', 'buy', 5, 300000, 4, '2026-11-04', '2026-11-04 14:00:01', '2026-11-04 14:00:01')`)
    await insert('ib2', sql`INSERT INTO ib_pending_fills (run_id, capture_id, side, shares, price, fee, filled_on, date_read, status, detected_side, detected_shares, detected_price, detected_fee, detected_filled_on, detected_at, created_at)
      VALUES (${ids.ibRun}, ${ids.ibCap}, 'sell', 1, 310000, NULL, '2026-11-05', 0, 'rejected', 'sell', 1, 310000, NULL, '2026-11-04', '2026-11-04 14:00:02', '2026-11-04 14:00:02')`)
    // VR: live columns only.
    await insert('vr1', sql`INSERT INTO vr_pending_fills (run_id, capture_id, side, shares, price, fee, filled_on, date_read, order_price, order_type, ordered_shares, order_time, status, created_at)
      VALUES (${ids.vrRun}, ${ids.vrCap}, 'buy', 6, 250000, 3, '2026-11-05', 1, 249000, 'LOC', 6, '10:00:00', 'pending', '2026-11-05 14:00:01')`)
    await insert('vr2', sql`INSERT INTO vr_pending_fills (run_id, capture_id, side, shares, price, fee, filled_on, date_read, status, created_at)
      VALUES (${ids.vrRun}, ${ids.vrCap}, 'sell', 2, 260000, NULL, '2026-11-06', 0, 'rejected', '2026-11-05 14:00:02')`)
    // Records of MR and IB decisions.
    await insert('mrRev1', sql`INSERT INTO mr_vision_reviews (run_id, capture_id, pending_fill_id, ticker, outcome, detected_side, detected_shares, detected_price, detected_filled_on, detected_fee, final_side, final_shares, final_price, final_filled_on, final_fee, edited, fee_overridden, created_at)
      VALUES (${ids.mrRun}, ${ids.mrCap}, ${ids.mr1}, 'TQQQ', 'confirmed', 'buy', 3, 451500, '2026-11-03', 7, 'buy', 4, 452000, '2026-11-03', 9, 1, 1, '2026-11-03 15:00:00')`)
    await insert('mrRev2', sql`INSERT INTO mr_vision_reviews (run_id, capture_id, pending_fill_id, ticker, outcome, detected_side, detected_shares, detected_price, edited, fee_overridden, created_at)
      VALUES (${ids.mrRun}, ${ids.mrCap}, ${ids.mr2}, 'TQQQ', 'rejected', 'sell', 2, 500000, 0, 0, '2026-11-03 15:01:00')`)
    await insert('ibRev1', sql`INSERT INTO ib_vision_reviews (run_id, capture_id, pending_fill_id, ticker, outcome, detected_side, detected_shares, detected_price, detected_filled_on, detected_fee, final_side, final_shares, final_price, final_filled_on, final_fee, edited, fee_overridden, created_at)
      VALUES (${ids.ibRun}, ${ids.ibCap}, ${ids.ib1}, 'SOXL', 'confirmed', 'buy', 5, 300000, '2026-11-04', 4, 'buy', 5, 300000, '2026-11-04', 4, 0, 0, '2026-11-04 15:00:00')`)

    // Rows that never had read values: an MR row from before 0008 and an IB row from before 0026, each with a kept-image review, and an MR row with no capture.
    await cap('ibOldCap', 'ibRun', 'hash-ib-old', '2026-10-02 14:00:00')
    await insert('ibOld', sql`INSERT INTO ib_pending_fills (run_id, capture_id, side, shares, price, fee, filled_on, date_read, status, created_at)
      VALUES (${ids.ibRun}, ${ids.ibOldCap}, 'buy', 1, 290000, 3, '2026-10-02', 1, 'confirmed', '2026-10-02 14:00:01')`)
    await insert('mrNoCap', sql`INSERT INTO mr_pending_fills (run_id, capture_id, side, ticker, shares, price, filled_on, status, detected_side, detected_shares, detected_price, detected_at)
      VALUES (${ids.mrRun}, NULL, 'buy', 'TQQQ', 1, 410000, '2026-10-03', 'pending', 'buy', 1, 410000, '2026-10-03 00:00:00')`)
    await insert('mrRevOld', sql`INSERT INTO mr_vision_reviews (run_id, capture_id, pending_fill_id, ticker, outcome, final_side, final_shares, final_price, final_filled_on, final_fee, edited, fee_overridden, created_at)
      VALUES (${ids.mrRun}, ${ids.mrOldCap}, ${ids.mrOld}, 'TQQQ', 'confirmed', 'buy', 1, 400000, '2026-10-01', 5, 0, 0, '2026-10-01 15:00:00')`)
    await insert('ibRevOld', sql`INSERT INTO ib_vision_reviews (run_id, capture_id, pending_fill_id, ticker, outcome, final_side, final_shares, final_price, final_filled_on, final_fee, edited, fee_overridden, created_at)
      VALUES (${ids.ibRun}, ${ids.ibOldCap}, ${ids.ibOld}, 'SOXL', 'confirmed', 'buy', 1, 290000, '2026-10-02', 3, 0, 0, '2026-10-02 15:00:00')`)

    // The move is run by 0052 and checked here, before 0055 drops the old tables and columns it reads: the journal now stops before 0055.
    journal.entries = all.filter((e) => Number(e.tag.slice(0, 4)) < 55)
    await writeFile(journalPath, JSON.stringify(journal))
    await migrate(scratch, { migrationsFolder: before })
  })

  afterAll(async () => {
    try {
      if (created) await parent!.$client.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
    } finally {
      if (before !== '') await rm(before, { recursive: true, force: true })
      await scratch?.$client.end()
      await parent?.$client.end()
    }
  })


  test('the unique pair of a waiting row holds', async () => {
    await expect(scratch!.execute(sql`INSERT INTO capture_reads (vision_call_id, position, side, ticker, shares, price, order_price_read, disposition, pending_strategy, pending_id) VALUES (1, 0, 'buy', 'X', 1, 1, 0, 'row', 'mr', ${ids.mr1})`)).rejects.toThrow()
  })
})
