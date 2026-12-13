import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import { getDb } from '../src/db/client'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

type Rows = Record<string, unknown>[]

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

  const q = async (query: ReturnType<typeof sql>): Promise<Rows> => {
    const [rows] = (await scratch!.execute(query)) as unknown as [Rows, unknown]
    return rows
  }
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

  const readOf = async (strategy: string, pendingId: number) =>
    (await q(sql`SELECT * FROM capture_reads WHERE pending_strategy = ${strategy} AND pending_id = ${pendingId}`))[0]!

  test('an MR row with read values becomes a read with disposition row and its review a decision', async () => {
    const r = await readOf('mr', ids.mr1!)
    expect(r).toMatchObject({
      capture_id: ids.mrCap, position: 0, side: 'buy', ticker: 'TQQQ', shares: 3, price: 451500, fee: 7, filled_on: '2026-11-03',
      order_type: 'LOC', order_price: 451000, order_price_read: 1, ordered_shares: 3, order_time: '09:31:02',
      disposition: 'row', pending_strategy: 'mr', correction_id: null, cites: null, set_aside_until: null, sample_expected: 0, legacy: 0,
    })
    expect(String(r.created_at)).toBe('2026-11-03 14:00:01')
    const second = await readOf('mr', ids.mr2!)
    expect(second).toMatchObject({ position: 1, side: 'sell', shares: 2, fee: null, filled_on: null, order_type: null, order_price: 0, order_price_read: 1, disposition: 'row' })
    expect(second.vision_call_id).toBe(r.vision_call_id)

    const [call] = await q(sql`SELECT * FROM vision_calls WHERE id = ${r.vision_call_id}`)
    expect(call).toMatchObject({ source: 'telegram', purpose: 'read', strategy: 'mr', run_id: ids.mrRun, model: 'unknown', prompt_version: 'unknown', outcome: 'ok', detail: null, fills: 2, ms: 0, image_hash: 'hash-mr' })
    expect(String(call!.called_at)).toBe('2026-11-03 14:00:00')
    const [cap] = await q(sql`SELECT vision_call_id, masked, sample_marked_at FROM captures WHERE id = ${ids.mrCap}`)
    expect(cap).toMatchObject({ vision_call_id: call!.id, masked: 0, sample_marked_at: null })

    const [d] = await q(sql`SELECT * FROM vision_reviews WHERE read_id = ${r.id}`)
    expect(d).toMatchObject({ capture_id: ids.mrCap, run_id: ids.mrRun, outcome: 'confirmed', final_side: 'buy', final_shares: 4, final_price: 452000, final_filled_on: '2026-11-03', final_fee: 9, final_order_price: 451000, fee_overridden: 1 })
    expect(String(d!.decided_at)).toBe('2026-11-03 15:00:00')
    const [rej] = await q(sql`SELECT * FROM vision_reviews WHERE read_id = ${second.id}`)
    expect(rej).toMatchObject({ outcome: 'rejected', final_order_price: null, final_side: null, final_shares: null, final_price: null, final_filled_on: null, final_fee: null, fee_overridden: 0 })
  })

  test('an MR row from before read values existed gets no read', async () => {
    expect(await q(sql`SELECT id FROM capture_reads WHERE pending_strategy = 'mr' AND pending_id = ${ids.mrOld}`)).toEqual([])
    const [cap] = await q(sql`SELECT vision_call_id FROM captures WHERE id = ${ids.mrOldCap}`)
    expect(cap!.vision_call_id).toBeNull()
    expect(await q(sql`SELECT id FROM vision_calls WHERE image_hash = 'hash-mr-old'`)).toEqual([])
  })

  test('an IB undated read has filled_on null', async () => {
    const dated = await readOf('ib', ids.ib1!)
    const undated = await readOf('ib', ids.ib2!)
    expect(dated).toMatchObject({ capture_id: ids.ibCap, position: 0, ticker: 'SOXL', side: 'buy', shares: 5, price: 300000, fee: 4, filled_on: '2026-11-04', order_type: null, order_price: 299000, order_price_read: 1, ordered_shares: null, order_time: null, disposition: 'row', legacy: 0 })
    expect(undated).toMatchObject({ position: 1, side: 'sell', shares: 1, price: 310000, fee: null, filled_on: null, order_type: null, order_price: null, order_price_read: 0, disposition: 'row' })
    const [call] = await q(sql`SELECT * FROM vision_calls WHERE id = ${dated.vision_call_id}`)
    expect(call).toMatchObject({ strategy: 'ib', run_id: ids.ibRun, fills: 2, model: 'unknown' })
  })

  test('a VR row becomes a legacy read', async () => {
    const r = await readOf('vr', ids.vr1!)
    expect(r).toMatchObject({
      capture_id: ids.vrCap, position: 0, ticker: 'QLD', side: 'buy', shares: 6, price: 250000, fee: 3, filled_on: '2026-11-05',
      order_type: 'LOC', order_price: 249000, order_price_read: 1, ordered_shares: 6, order_time: '10:00:00', disposition: 'row', legacy: 1,
    })
    const r2 = await readOf('vr', ids.vr2!)
    expect(r2).toMatchObject({ position: 1, filled_on: null, order_price: null, order_price_read: 0, legacy: 1 })
    const [call] = await q(sql`SELECT strategy, run_id, fills, model, prompt_version FROM vision_calls WHERE id = ${r.vision_call_id}`)
    expect(call).toMatchObject({ strategy: 'vr', run_id: ids.vrRun, fills: 2, model: 'legacy', prompt_version: 'legacy' })
    expect(await q(sql`SELECT id FROM vision_reviews WHERE read_id IN (${r.id}, ${r2.id})`)).toEqual([])
  })

  test('a row with no read values, or no capture, gets no read, no call and no record', async () => {
    expect(await q(sql`SELECT id FROM capture_reads WHERE pending_strategy = 'ib' AND pending_id = ${ids.ibOld}`)).toEqual([])
    expect(await q(sql`SELECT id FROM capture_reads WHERE pending_strategy = 'mr' AND pending_id = ${ids.mrNoCap}`)).toEqual([])
    expect(await q(sql`SELECT id FROM vision_calls WHERE image_hash = 'hash-ib-old'`)).toEqual([])
    const [cap] = await q(sql`SELECT vision_call_id FROM captures WHERE id = ${ids.ibOldCap}`)
    expect(cap!.vision_call_id).toBeNull()
    // Their reviews stay in the old tables only; the deploy note's count query finds exactly them.
    expect(Number((await q(sql`SELECT COUNT(*) AS n FROM mr_vision_reviews v JOIN mr_pending_fills p ON p.id = v.pending_fill_id WHERE p.detected_at IS NULL`))[0]!.n)).toBe(1)
    expect(Number((await q(sql`SELECT COUNT(*) AS n FROM ib_vision_reviews v JOIN ib_pending_fills p ON p.id = v.pending_fill_id WHERE p.detected_at IS NULL`))[0]!.n)).toBe(1)
    expect(await q(sql`SELECT id FROM vision_reviews WHERE capture_id IN (${ids.mrOldCap}, ${ids.ibOldCap})`)).toEqual([])
  })

  test('a call takes the id of its capture, so no helper column is needed, and a moved MR or IB call is unknown while a moved VR call is legacy', async () => {
    const calls = await q(sql`SELECT v.id, v.model, v.prompt_version, c.id AS capture_id FROM vision_calls v JOIN captures c ON c.vision_call_id = v.id ORDER BY v.id`)
    expect(calls.map((c) => [c.id, c.capture_id, c.model, c.prompt_version])).toEqual([
      [ids.mrCap, ids.mrCap, 'unknown', 'unknown'], [ids.ibCap, ids.ibCap, 'unknown', 'unknown'], [ids.vrCap, ids.vrCap, 'legacy', 'legacy'],
    ])
    expect(await q(sql`SHOW COLUMNS FROM vision_calls LIKE 'migrate_capture_id'`)).toEqual([])
    // New calls go on after the highest moved id.
    const [res] = (await scratch!.execute(sql`INSERT INTO vision_calls (source, purpose, model, prompt_version, outcome, fills, ms, image_hash) VALUES ('web', 'read', 'm', 'abcdef012345', 'ok', 0, 1, 'h')`)) as unknown as [{ insertId: number }, unknown]
    expect(res.insertId).toBeGreaterThan(Math.max(ids.mrCap!, ids.ibCap!, ids.vrCap!))
    await scratch!.execute(sql`DELETE FROM vision_calls WHERE id = ${res.insertId}`)
  })

  test('a capture with no read gets no call', async () => {
    const [cap] = await q(sql`SELECT vision_call_id FROM captures WHERE id = ${ids.emptyCap}`)
    expect(cap!.vision_call_id).toBeNull()
    expect(Number((await q(sql`SELECT COUNT(*) AS n FROM vision_calls`))[0]!.n)).toBe(3)
  })

  test('every mr/ib review is moved and linked to its read', async () => {
    const rows = await q(sql`SELECT v.run_id, v.capture_id, r.pending_strategy, r.pending_id FROM vision_reviews v JOIN capture_reads r ON r.id = v.read_id ORDER BY v.id`)
    expect(rows.map((r) => `${r.pending_strategy}:${r.pending_id}`).sort()).toEqual([`ib:${ids.ib1}`, `mr:${ids.mr1}`, `mr:${ids.mr2}`].sort())
    expect(Number((await q(sql`SELECT COUNT(*) AS n FROM vision_reviews`))[0]!.n)).toBe(3)
    const [ib] = await q(sql`SELECT v.* FROM vision_reviews v JOIN capture_reads r ON r.id = v.read_id WHERE r.pending_strategy = 'ib'`)
    expect(ib).toMatchObject({ run_id: ids.ibRun, capture_id: ids.ibCap, outcome: 'confirmed', final_shares: 5, final_fee: 4, final_order_price: 299000, fee_overridden: 0 })
  })

  test('the old tables and columns are still there, untouched', async () => {
    expect(Number((await q(sql`SELECT COUNT(*) AS n FROM mr_vision_reviews`))[0]!.n)).toBe(3)
    expect(Number((await q(sql`SELECT COUNT(*) AS n FROM ib_vision_reviews`))[0]!.n)).toBe(2)
    expect((await q(sql`SELECT detected_price FROM mr_pending_fills WHERE id = ${ids.mr1}`))[0]!.detected_price).toBe(451500)
    expect((await q(sql`SELECT detected_at FROM ib_pending_fills WHERE id = ${ids.ib1}`))[0]!.detected_at).not.toBeNull()
  })

  test('the unique pair of a waiting row holds', async () => {
    await expect(scratch!.execute(sql`INSERT INTO capture_reads (vision_call_id, position, side, ticker, shares, price, order_price_read, disposition, pending_strategy, pending_id) VALUES (1, 0, 'buy', 'X', 1, 1, 0, 'row', 'mr', ${ids.mr1})`)).rejects.toThrow()
  })

  test('0055 applied over the moved data drops the old tables and columns and leaves the moved rows as they were', async () => {
    const reads = await q(sql`SELECT * FROM capture_reads ORDER BY id`)
    const reviews = await q(sql`SELECT * FROM vision_reviews ORDER BY id`)
    const calls = await q(sql`SELECT * FROM vision_calls ORDER BY id`)
    expect(reads.length).toBeGreaterThan(0)
    expect(reviews).toHaveLength(3)
    journal.entries = all
    await writeFile(journalPath, JSON.stringify(journal))
    await migrate(scratch!, { migrationsFolder: before })
    expect(await q(sql`SELECT * FROM capture_reads ORDER BY id`)).toEqual(reads)
    expect(await q(sql`SELECT * FROM vision_reviews ORDER BY id`)).toEqual(reviews)
    expect(await q(sql`SELECT * FROM vision_calls ORDER BY id`)).toEqual(calls)
    expect(await q(sql`SHOW TABLES LIKE '%vision_reviews'`)).toHaveLength(1)
    expect(await q(sql`SHOW TABLES LIKE 'mr_vision_reviews'`)).toEqual([])
    expect(await q(sql`SHOW TABLES LIKE 'ib_vision_reviews'`)).toEqual([])
    for (const table of ['mr_pending_fills', 'ib_pending_fills']) {
      const fields = (await q(sql.raw(`SHOW COLUMNS FROM ${table}`))).map((c) => String(c.Field))
      expect(fields.filter((f) => f.startsWith('detected_') || f === 'fee_override')).toEqual([])
      expect(fields).toContain('price')
    }
  })
})
