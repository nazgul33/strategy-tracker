import { describe, test, expect, beforeAll } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { sql, type SQL } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import type { PendingDecisionPatch } from '../src/domain/booking'
import type { NewOrder, OrderStatus } from '../src/domain/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  // The driver returns [rows, fields] for a SELECT; drizzle types raw execute as the write header.
  async function selectRows<T>(q: SQL): Promise<T[]> {
    const [rows] = (await db.execute(q)) as unknown as [T[], unknown]
    return rows
  }

  test('round trip run state', async () => {
    const state: any = {
      buckets: [
        { index: 0, state: 'held', shares: 10, buyPrice: 9007199254740993n, buyFeeCents: 5, filledOn: '2026-01-01' },
        { index: 1, state: 'held', shares: 5, buyPrice: 12345n, buyFeeCents: 2, filledOn: '2026-01-02' },
        { index: 2, state: 'held', shares: 7, buyPrice: 9999999999999999n, buyFeeCents: 1, filledOn: '2026-01-03' },
      ],
      cashCents: 1000,
      closed: [],
      ages: { 0: 3, 1: 1, 2: 2 },
    }
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'run-'+Date.now(), poolCents: 10000, costPpm: 100, initialRunState: state })
    await repos.bucketRepo.saveState(runId, state)
    const loaded = await repos.bucketRepo.loadState(runId)
    expect(loaded.buckets[0].buyPrice).toBe(9007199254740993n)
    expect(typeof loaded.buckets[0].buyPrice).toBe('bigint')
    expect(loaded.ages[0]).toBe(3)
    expect(typeof loaded.ages[0]).toBe('number')
    expect(loaded.cashCents).toBe(1000)
  })

  test('capture dedup', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'T'+Date.now(), name: 'run2-'+Date.now(), poolCents: 1000, costPpm: 10 })
    const hash = 'h'+Date.now()
    expect(await repos.captureRepo.findByHash(runId, hash)).toBeNull()
    await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: hash, status: 'pending' })
    const found = await repos.captureRepo.findByHash(runId, hash)
    expect(found).toEqual({ id: expect.any(Number), status: 'pending' })
    await repos.captureRepo.setStatus(found!.id, 'parsed')
    expect((await repos.captureRepo.findByHash(runId, hash))!.status).toBe('parsed')
    const r = await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: hash, status: 'pending' })
    expect(r.inserted).toBe(false)
  })

  test('orders markStale', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'X'+Date.now(), name: 'run3-'+Date.now(), poolCents: 1000, costPpm: 10 })
    const today = '2026-02-10'
    const old = '2026-02-09'
    await repos.orderRepo.insertMany([
      { runId, tradeDate: old, kind: 'buy_loc', bucketIdx: 0, limitPrice: 100n, shares: 1, status: 'open' },
      { runId, tradeDate: today, kind: 'buy_loc', bucketIdx: 1, limitPrice: 100n, shares: 1, status: 'open' },
      { runId, tradeDate: old, kind: 'buy_loc', bucketIdx: 2, limitPrice: 100n, shares: 1, status: 'filled' },
    ])
    const cnt = await repos.orderRepo.markStale(today)
    expect(cnt).toBeGreaterThanOrEqual(1)
    const list = await repos.orderRepo.listForDate(today)
    expect(list.length).toBeGreaterThanOrEqual(1)
  })

  test('orders listOpenForDate lists only the open orders of that date', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'O'+Date.now(), name: 'open-for-date-'+Date.now(), poolCents: 1000, costPpm: 10 })
    const day = '2026-02-12'
    await repos.orderRepo.insertMany([
      { runId, tradeDate: day, kind: 'buy_loc', bucketIdx: 0, limitPrice: 100n, shares: 1, status: 'open' },
      { runId, tradeDate: day, kind: 'sell_loc', bucketIdx: 1, limitPrice: 100n, shares: 1, status: 'filled' },
      { runId, tradeDate: day, kind: 'stop_sell', bucketIdx: 2, limitPrice: 100n, shares: 1, status: 'cancelled' },
      { runId, tradeDate: day, kind: 'buy_loc', bucketIdx: 3, limitPrice: 100n, shares: 1, status: 'stale' },
      { runId, tradeDate: '2026-02-13', kind: 'buy_loc', bucketIdx: 4, limitPrice: 100n, shares: 1, status: 'open' },
    ])
    const open = (await repos.orderRepo.listOpenForDate(day)).filter((o) => o.runId === runId)
    expect(open.map((o) => [o.bucketIdx, o.status])).toEqual([[0, 'open']])
    expect((await repos.orderRepo.listForDate(day)).filter((o) => o.runId === runId)).toHaveLength(4)
  })

  test('pending decide merges', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'Y'+Date.now(), name: 'run4-'+Date.now(), poolCents: 1000, costPpm: 10 })
    const id = await repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: 0, side: 'buy', ticker: 'Y', shares: 5, price: 100n, fee: 1, filledOn: '2026-02-10', status: 'pending' })
    const inserted = (await repos.pendingRepo.get(id))!
    const patch: PendingDecisionPatch = { side: inserted.side, shares: 7, price: inserted.price, fee: inserted.fee ?? 0, filledOn: inserted.filledOn, bucketIdx: inserted.bucketIdx ?? 0 }
    const first = await repos.pendingRepo.decide(id, 'confirmed', patch)
    expect(first).toBe(true)
    const rows = await repos.pendingRepo.listPending()
    // the decided row must no longer be pending for this run
    expect(rows.filter((r) => r.runId === runId).length).toBe(0)
    // second decide (any status) is a no-op: atomic pending-state guard
    const second = await repos.pendingRepo.decide(id, 'rejected')
    expect(second).toBe(false)
    const after = await repos.pendingRepo.get(id)
    expect(after!.status).toBe('confirmed')
    expect(Number(after!.shares)).toBe(7)
  })

  test('pendingRepo.update stores an edit on a pending row only', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'U' + Date.now(), name: 'run-upd-' + Date.now(), poolCents: 1000, costPpm: 10 })
    const id = await repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'U', shares: 5, price: 100n, fee: 1, filledOn: '2026-02-10', status: 'pending' })
    expect(await repos.pendingRepo.update(id, { side: 'sell', shares: 3, price: 123456n, fee: null, filledOn: '2026-02-11' })).toBe(true)
    expect(await repos.pendingRepo.get(id)).toMatchObject({ status: 'pending', side: 'sell', shares: 3, price: 123456n, fee: null, filledOn: '2026-02-11' })
    await repos.pendingRepo.decide(id, 'rejected')
    expect(await repos.pendingRepo.update(id, { side: 'buy', shares: 9, price: 1n, fee: 2, filledOn: '2026-02-12' })).toBe(false)
    expect(await repos.pendingRepo.get(id)).toMatchObject({ status: 'rejected', side: 'sell', shares: 3 })
  })

  test('pendingRepo.insert returns the new row id', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'P' + Date.now(), name: 'run-pid-' + Date.now(), poolCents: 1000, costPpm: 10 })
    const id = await repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: 0, side: 'buy', ticker: 'P', shares: 5, price: 100n, fee: 1, filledOn: '2026-02-10', status: 'pending' })
    expect(Number.isInteger(id) && id > 0).toBe(true)
    expect((await repos.pendingRepo.get(id))!.id).toBe(id)
  })

  test('runRepo.updateStatusMany returns the number of rows it moved', async () => {
    const mk = (n: string) => repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M' + Date.now(), name: `run-many-${n}-${Date.now()}`, poolCents: 1000, costPpm: 10 })
    const a = await mk('a')
    const b = await mk('b')
    expect(await repos.runRepo.updateStatusMany([a, b, 999999999], ['active'], 'paused')).toBe(2)
    expect(await repos.runRepo.updateStatusMany([a, b, 999999999], ['active'], 'paused')).toBe(0)
  })

  test('DATE columns come back as date strings, not Date objects', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'D' + Date.now(), name: 'run5-' + Date.now(), poolCents: 1000, costPpm: 10 })
    await repos.fillRepo.insert({ runId, bucketIdx: 0, side: 'buy', ticker: 'D', shares: 10, price: 100n, fee: 1, filledOn: '2026-02-10', source: 'manual' })
    const fills = await repos.fillRepo.listForRun(runId)
    expect(fills.length).toBe(1)
    // Without dateStrings on the pool, the driver+drizzle mapping turns DATE
    // columns into Date instances — the only server-side value that would
    // serialize as a `2026-02-10T00:00:00.000Z` timestamp on the JSON wire.
    const raw = fills[0].filledOn
    expect((raw as unknown) instanceof Date).toBe(false)
    const wire = JSON.parse(JSON.stringify({ filledOn: raw })).filledOn
    expect(typeof wire).toBe('string')
    expect(wire).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('0002 migration rewrites done rows before shrinking the enum', async () => {
    // widen back to the legacy enum so a `done` row is insertable again
    await db.execute(sql.raw(`ALTER TABLE strategy_runs MODIFY status enum('active','paused','closed','done') NOT NULL DEFAULT 'active'`))
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M', name: 'done-' + Date.now(), poolCents: 100, costPpm: 10 })
    await db.execute(sql.raw(`UPDATE strategy_runs SET status = 'done' WHERE id = ${runId}`))
    const migrationsDir = new URL('../db/migrations/', import.meta.url)
    const candidates: string[] = []
    for await (const path of new Bun.Glob('0002_*.sql').scan({ cwd: fileURLToPath(migrationsDir) })) {
      candidates.push(path)
    }
    const fileName = candidates.sort()[0] // deterministic: earliest 0002_* tag wins
    expect(fileName).toBeDefined()
    // replay exactly the chunks drizzle's migrator executes: statements separated by `--> statement-breakpoint`
    const text = await Bun.file(new URL(fileName!, migrationsDir)).text()
    for (const chunk of text.split('--> statement-breakpoint')) {
      const stmt = chunk.trim()
      if (stmt === '') continue
      await db.execute(sql.raw(stmt))
    }
    expect((await repos.runRepo.get(runId))!.status).toBe('closed')
    // enum is really narrower again: writing `done` must now be rejected
    let rejected = false
    try { await db.execute(sql.raw(`UPDATE strategy_runs SET status = 'done' WHERE id = ${runId}`)) } catch { rejected = true }
    expect(rejected).toBe(true)
  })
})
