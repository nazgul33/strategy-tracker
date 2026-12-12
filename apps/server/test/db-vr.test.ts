import { describe, test, expect, beforeAll } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { vrCycles } from '../src/db/schema'
import { VrNameTakenError, type NewVrCycle, type NewVrPending, type NewVrRun } from '../src/domain/vr/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: value rebalancing repositories', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  async function selectRows<T>(q: SQL): Promise<T[]> {
    const [rows] = (await db.execute(q)) as unknown as [T[], unknown]
    return rows
  }
  const count = async (table: 'vr_runs' | 'vr_cash_moves') =>
    Number((await selectRows<{ n: number }>(sql.raw(`SELECT COUNT(*) AS n FROM ${table}`)))[0]!.n)

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const newVr = (over: Partial<NewVrRun> = {}): NewVrRun => {
    const u = uniq()
    return {
      ticker: 'V' + u.slice(-10), name: 'vr-' + u, costPpm: 25,
      g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 12_300,
      initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02', ...over,
    }
  }
  const newCycle = (runId: number, seq: number, over: Partial<NewVrCycle> = {}): NewVrCycle => ({
    runId, seq, scheduledStart: '2026-11-02', startDate: '2026-11-02',
    vCents: 1_000_000, bandMinCents: 850_000, bandMaxCents: 1_150_000, openShares: 100, openPoolCents: 250_000, buyBudgetCents: 125_000,
    buyLot: 5, sellLot: 5, prevClose: null, evalCents: null, poolBeforeCents: null,
    g: 10, formula: 'skill', depositCents: 0, vKept: false, openFillId: 0, ...over,
  })

  test('create writes the run, its settings and the opening cash in one go', async () => {
    const input = newVr()
    const id = await repos.vrRunRepo.create(input)
    const row = (await repos.vrRunRepo.get(id))!
    expect(row).toMatchObject({
      id, strategyKey: 'value-rebalancing', ticker: input.ticker, name: input.name, costPpm: 25, status: 'active',
      g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 12_300, initialVCents: 1_000_000,
    })
    expect(Object.keys(row).sort()).toEqual(['bandPpm', 'costPpm', 'createdAt', 'cycleDepositCents', 'formula', 'g', 'id', 'initialVCents', 'name', 'spendLimitPpm', 'status', 'strategyKey', 'ticker'])
    const moves = await repos.vrCashRepo.listForRun(id)
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatchObject({ runId: id, kind: 'open', amountCents: 250_000, movedOn: '2026-11-02', note: null, cycleId: null })
    expect(await selectRows(sql`SELECT strategy_key FROM strategy_runs WHERE id = ${id}`)).toEqual([{ strategy_key: 'value-rebalancing' }])
    expect((await repos.vrRunRepo.list()).filter((r) => r.id === id)).toHaveLength(1)
  })

  test('a taken name is refused and leaves nothing behind', async () => {
    const input = newVr()
    await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M' + uniq().slice(-10), name: input.name, poolCents: 1000, costPpm: 10 })
    const runsBefore = await count('vr_runs')
    const movesBefore = await count('vr_cash_moves')
    await expect(repos.vrRunRepo.create(input)).rejects.toBeInstanceOf(VrNameTakenError)
    expect(await count('vr_runs')).toBe(runsBefore)
    expect(await count('vr_cash_moves')).toBe(movesBefore)
    // a second VR run with the same name is refused as well
    const dup = newVr()
    await repos.vrRunRepo.create(dup)
    await expect(repos.vrRunRepo.create({ ...newVr(), name: dup.name })).rejects.toBeInstanceOf(VrNameTakenError)
  })

  test('a name that contains the word duplicate is still created', async () => {
    const id = await repos.vrRunRepo.create(newVr({ name: 'duplicate-' + uniq() }))
    expect(await repos.vrRunRepo.get(id)).not.toBeNull()
  })

  test('each strategy sees only its own runs', async () => {
    const mrId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M' + uniq().slice(-10), name: 'mr-' + uniq(), poolCents: 1000, costPpm: 10 })
    const vrId = await repos.vrRunRepo.create(newVr())
    expect(await repos.vrRunRepo.get(mrId)).toBeNull()
    expect((await repos.vrRunRepo.list()).some((r) => r.id === mrId)).toBe(false)
    expect(await repos.runRepo.get(vrId)).toBeNull()
    expect((await repos.runRepo.list()).some((r) => r.id === vrId)).toBe(false)
    const both = (await repos.sharedRunRepo.getMany([vrId, mrId])).sort((a, b) => a.id - b.id)
    expect(both.map((r) => [r.id, r.strategyKey])).toEqual([[mrId, 'mean-reversion'], [vrId, 'value-rebalancing']])
    expect(Object.keys(both[0]!).sort()).toEqual(['costPpm', 'createdAt', 'id', 'name', 'status', 'strategyKey', 'ticker'])
    expect(await repos.sharedRunRepo.getMany([])).toEqual([])
    const ids = (await repos.vrRunRepo.list()).map((r) => r.id)
    expect(ids).toEqual([...ids].sort((a, b) => a - b))
  })

  test('vrRunRepo.updateStatus leaves an MR run alone, and updateSettings round-trips', async () => {
    const mrId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M' + uniq().slice(-10), name: 'mr-' + uniq(), poolCents: 1000, costPpm: 10 })
    const vrId = await repos.vrRunRepo.create(newVr())
    await repos.vrRunRepo.updateStatus(mrId, 'paused')
    expect((await repos.runRepo.get(mrId))!.status).toBe('active')
    await repos.vrRunRepo.updateStatus(vrId, 'paused')
    expect((await repos.vrRunRepo.get(vrId))!.status).toBe('paused')

    await repos.vrRunRepo.updateSettings(vrId, { g: 7, formula: 'basic', bandPpm: 100_000, spendLimitPpm: 400_000, cycleDepositCents: 5_000 })
    expect(await repos.vrRunRepo.get(vrId)).toMatchObject({ g: 7, formula: 'basic', bandPpm: 100_000, spendLimitPpm: 400_000, cycleDepositCents: 5_000, initialVCents: 1_000_000 })
  })

  test('cycles: open writes the cycle and a deposit that carries its id; reads order by seq', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    expect(await repos.vrCycleRepo.latest(runId)).toBeNull()
    const second = await repos.vrCycleRepo.open(newCycle(runId, 2, { prevClose: 1_234_500n, evalCents: 900_000, poolBeforeCents: 200_000, depositCents: 7_000, vKept: true }),
      { runId, kind: 'deposit', amountCents: 7_000, movedOn: '2026-11-16', note: null })
    const first = await repos.vrCycleRepo.open(newCycle(runId, 1), null)
    expect((await repos.vrCycleRepo.listForRun(runId)).map((c) => c.seq)).toEqual([1, 2])
    const latest = (await repos.vrCycleRepo.latest(runId))!
    expect(second).toEqual(latest)
    expect(latest).toMatchObject({ id: second.id, seq: 2, prevClose: 1_234_500n, evalCents: 900_000, poolBeforeCents: 200_000, depositCents: 7_000, vKept: true, formula: 'skill', g: 10 })
    expect((await repos.vrCycleRepo.listForRun(runId))[0]).toMatchObject({ id: first.id, prevClose: null, evalCents: null, poolBeforeCents: null, vKept: false })
    const moves = await repos.vrCashRepo.listForRun(runId)
    expect(moves.filter((m) => m.kind === 'deposit').map((m) => m.cycleId)).toEqual([second.id])
  })

  test('openFillId round-trips and the column defaults to 0', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    await repos.vrCycleRepo.open(newCycle(runId, 1, { openFillId: 4_321 }), null)
    expect((await repos.vrCycleRepo.latest(runId))!.openFillId).toBe(4_321)
    const { openFillId: _omit, ...withoutIt } = newCycle(runId, 2)
    await db.insert(vrCycles).values(withoutIt as typeof vrCycles.$inferInsert)
    expect((await repos.vrCycleRepo.latest(runId))!).toMatchObject({ seq: 2, openFillId: 0 })
  })

  test('a second open with the same run and seq rejects and adds no cash move', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    await repos.vrCycleRepo.open(newCycle(runId, 1), null)
    const before = await repos.vrCashRepo.listForRun(runId)
    await expect(repos.vrCycleRepo.open(newCycle(runId, 1), { runId, kind: 'deposit', amountCents: 1_000, movedOn: '2026-11-16', note: null })).rejects.toThrow()
    expect(await repos.vrCashRepo.listForRun(runId)).toEqual(before)
    expect(await repos.vrCycleRepo.listForRun(runId)).toHaveLength(1)
  })

  test('fills are run-scoped and listed by date, then id', async () => {
    const a = await repos.vrRunRepo.create(newVr())
    const b = await repos.vrRunRepo.create(newVr())
    const fill = (runId: number, filledOn: string, shares: number) => ({ runId, side: 'buy' as const, shares, price: 500_000n, fee: 3, filledOn, source: 'manual' as const })
    const late = await repos.vrFillRepo.insert(fill(a, '2026-11-09', 1))
    const early1 = await repos.vrFillRepo.insert(fill(a, '2026-11-03', 2))
    const early2 = await repos.vrFillRepo.insert(fill(a, '2026-11-03', 3))
    expect((await repos.vrFillRepo.listForRun(a)).map((f) => f.id)).toEqual([early1, early2, late])
    expect(await repos.vrFillRepo.get(b, late)).toBeNull()
    expect((await repos.vrFillRepo.get(a, late))!.price).toBe(500_000n)

    const before = await repos.vrFillRepo.listForRun(a)
    await repos.vrFillRepo.update(b, early1, { side: 'sell', shares: 99, price: 1n, fee: 9, filledOn: '2026-12-01' })
    await repos.vrFillRepo.deleteById(b, early1)
    expect(await repos.vrFillRepo.listForRun(a)).toEqual(before)

    await repos.vrFillRepo.update(a, early1, { side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10' })
    expect(await repos.vrFillRepo.get(a, early1)).toMatchObject({ side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10', source: 'manual' })
    const patch = { side: 'sell' as const, shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10' }
    await repos.vrFillRepo.update(a, early1, { ...patch, orderPrice: 590_000n })
    expect((await repos.vrFillRepo.get(a, early1))!.orderPrice).toBe(590_000n)
    await repos.vrFillRepo.update(a, early1, patch)
    expect((await repos.vrFillRepo.get(a, early1))!.orderPrice).toBe(590_000n)
    await repos.vrFillRepo.update(a, early1, { ...patch, orderPrice: null })
    expect((await repos.vrFillRepo.get(a, early1))!.orderPrice).toBeNull()
    await repos.vrFillRepo.deleteById(a, early2)
    expect((await repos.vrFillRepo.listForRun(a)).map((f) => f.id)).toEqual([late, early1])
  })

  test('cash moves are run-scoped and listed by date, then id', async () => {
    const a = await repos.vrRunRepo.create(newVr({ openedOn: '2026-11-02' }))
    const b = await repos.vrRunRepo.create(newVr())
    const move = (runId: number, movedOn: string, amountCents: number) => ({ runId, kind: 'adjust' as const, amountCents, movedOn, note: null, cycleId: null })
    const late = await repos.vrCashRepo.insert(move(a, '2026-11-20', -500))
    const early1 = await repos.vrCashRepo.insert(move(a, '2026-11-05', 100))
    const early2 = await repos.vrCashRepo.insert(move(a, '2026-11-05', 200))
    const opening = (await repos.vrCashRepo.listForRun(a))[0]!
    expect(opening.kind).toBe('open')
    expect((await repos.vrCashRepo.listForRun(a)).map((m) => m.id)).toEqual([opening.id, early1, early2, late])
    expect(await repos.vrCashRepo.get(b, late)).toBeNull()

    const before = await repos.vrCashRepo.listForRun(a)
    await repos.vrCashRepo.update(b, early1, { amountCents: 9, movedOn: '2026-12-01', note: 'x' })
    await repos.vrCashRepo.deleteById(b, early1)
    expect(await repos.vrCashRepo.listForRun(a)).toEqual(before)

    await repos.vrCashRepo.update(a, late, { amountCents: -700, movedOn: '2026-11-21', note: 'fix' })
    expect(await repos.vrCashRepo.get(a, late)).toMatchObject({ kind: 'adjust', amountCents: -700, movedOn: '2026-11-21', note: 'fix' })
    await repos.vrCashRepo.deleteById(a, early2)
    expect((await repos.vrCashRepo.listForRun(a)).map((m) => m.id)).toEqual([opening.id, early1, late])
  })

  test('a cycle with money above INT32 round-trips', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const big = 3_000_000_000
    await repos.vrCycleRepo.open(newCycle(runId, 1, { vCents: big, bandMinCents: big - 1, bandMaxCents: big, openPoolCents: big, buyBudgetCents: big, evalCents: big, poolBeforeCents: big }), null)
    expect(await repos.vrCycleRepo.latest(runId)).toMatchObject({ vCents: big, bandMinCents: big - 1, bandMaxCents: big, openPoolCents: big, buyBudgetCents: big, evalCents: big, poolBeforeCents: big })
  })

  test('vrDayNoticeRepo put is idempotent and has reads it', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const other = await repos.vrRunRepo.create(newVr())
    const n = repos.vrDayNoticeRepo
    expect(await n.has(runId, '2026-11-09', 'vr-held')).toBe(false)
    await n.put(runId, '2026-11-09', 'vr-held')
    await n.put(runId, '2026-11-09', 'vr-held')
    expect(await n.has(runId, '2026-11-09', 'vr-held')).toBe(true)
    expect(await n.has(runId, '2026-11-09', 'vr-split-held')).toBe(false)
    expect(await n.has(runId, '2026-11-10', 'vr-held')).toBe(false)
    expect(await n.has(other, '2026-11-09', 'vr-held')).toBe(false)
    const rows = await selectRows(sql`SELECT kind FROM vr_day_notices WHERE run_id = ${runId}`)
    expect(rows).toHaveLength(1)
  })

  test('vrDayNoticeRepo drop removes one (run, day, kind) row and ignores a missing one', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const n = repos.vrDayNoticeRepo
    await n.put(runId, '2026-11-09', 'vr-held')
    await n.put(runId, '2026-11-09', 'vr-split-held')
    await n.drop(runId, '2026-11-09', 'vr-held')
    await n.drop(runId, '2026-11-09', 'vr-held')
    expect(await n.has(runId, '2026-11-09', 'vr-held')).toBe(false)
    expect(await n.has(runId, '2026-11-09', 'vr-split-held')).toBe(true)
  })

  test('vrIdempotencyRepo sweep deletes rows older than the cutoff only', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const put = (key: string, at: string) => db.execute(sql`INSERT INTO vr_idempotency_keys (run_id, idem_key, route, body_hash, entity_id, created_at) VALUES (${runId}, ${key}, 'fill', ${'a'.repeat(64)}, 7, ${at})`)
    await put('old-1', '2020-01-01 00:00:00')
    await put('old-2', '2020-06-01 12:00:00')
    await put('fresh', '2026-12-01 00:00:00')
    expect(await repos.vrIdempotencyRepo.get(runId, 'missing')).toBeNull()
    expect(await repos.vrIdempotencyRepo.get(runId, 'old-1')).toEqual({ route: 'fill', bodyHash: 'a'.repeat(64), entityId: 7, createdAt: new Date('2020-01-01T00:00:00Z') })
    expect(await repos.vrIdempotencyRepo.sweep(new Date('2021-01-01T00:00:00Z'))).toBe(2)
    expect(await repos.vrIdempotencyRepo.get(runId, 'old-1')).toBeNull()
    expect(await repos.vrIdempotencyRepo.get(runId, 'old-2')).toBeNull()
    expect(await repos.vrIdempotencyRepo.get(runId, 'fresh')).not.toBeNull()
    expect(await repos.vrIdempotencyRepo.sweep(new Date('2021-01-01T00:00:00Z'))).toBe(0)
  })

  test('the key row and the fill commit together; a failing fill insert leaves no key', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const fill = { runId, side: 'buy' as const, shares: 10, price: 451_500n, fee: 3, filledOn: '2026-11-04', source: 'manual' as const }
    const fillId = await repos.vrFillRepo.insert(fill, { key: 'fill-key', route: 'fill', bodyHash: 'c'.repeat(64) })
    expect(await repos.vrIdempotencyRepo.get(runId, 'fill-key')).toMatchObject({ route: 'fill', bodyHash: 'c'.repeat(64), entityId: fillId })
    const cashId = await repos.vrCashRepo.insert({ runId, kind: 'deposit', amountCents: 5_000, movedOn: '2026-11-05', note: null, cycleId: null }, { key: 'cash-key', route: 'cash', bodyHash: 'd'.repeat(64) })
    expect(await repos.vrIdempotencyRepo.get(runId, 'cash-key')).toMatchObject({ route: 'cash', entityId: cashId })

    const fills = async () => Number((await selectRows<{ n: number }>(sql`SELECT COUNT(*) AS n FROM vr_fills WHERE run_id = ${runId}`))[0]!.n)
    const before = await fills()
    await expect(repos.vrFillRepo.insert({ ...fill, shares: null as unknown as number }, { key: 'lost-key', route: 'fill', bodyHash: 'e'.repeat(64) })).rejects.toThrow()
    expect(await fills()).toBe(before)
    expect(await repos.vrIdempotencyRepo.get(runId, 'lost-key')).toBeNull()

    // the key row failing (a key this run already stores) rolls the fill back too
    await expect(repos.vrFillRepo.insert(fill, { key: 'fill-key', route: 'fill', bodyHash: 'c'.repeat(64) })).rejects.toThrow()
    expect(await fills()).toBe(before)
  })

  test('idempotency keys that differ only in case are two keys', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const put = (key: string) => db.execute(sql`INSERT INTO vr_idempotency_keys (run_id, idem_key, route, body_hash, entity_id) VALUES (${runId}, ${key}, 'fill', ${'a'.repeat(64)}, 1)`)
    await put('Abc-1')
    await put('abc-1')
    expect(await repos.vrIdempotencyRepo.get(runId, 'ABC-1')).toBeNull()
    expect(await repos.vrIdempotencyRepo.get(runId, 'Abc-1')).not.toBeNull()
    await expect(put('Abc-1')).rejects.toThrow()
  })

  const identity = { orderType: '매수', orderedShares: 12, orderTime: '09:31:05' }
  const pendingRow = (runId: number, captureId: number, over: Partial<NewVrPending> = {}): NewVrPending =>
    ({ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })

  test('the identity columns round-trip on fills and waiting rows, and are null when absent', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const fill = { runId, side: 'buy' as const, shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture' as const }
    const withId = await repos.vrFillRepo.insert({ ...fill, ...identity })
    const without = await repos.vrFillRepo.insert(fill)
    expect(await repos.vrFillRepo.get(runId, withId)).toMatchObject(identity)
    expect(await repos.vrFillRepo.get(runId, without)).toMatchObject({ orderType: null, orderedShares: null, orderTime: null })

    const [a, b] = await repos.vrPendingRepo.insertMany([pendingRow(runId, 900_001, identity), pendingRow(runId, 900_001)])
    expect(await repos.vrPendingRepo.get(runId, a!)).toMatchObject(identity)
    expect(await repos.vrPendingRepo.get(runId, b!)).toMatchObject({ orderType: null, orderedShares: null, orderTime: null })

    const booked = (await repos.vrPendingRepo.confirm(runId, a!, { ...fill, ...identity }))!
    expect(await repos.vrFillRepo.get(runId, booked)).toMatchObject(identity)
  })

  test('insertCapture writes the rows and the shown records together, a shown record pointing at a row by its index', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const bookedId = await repos.vrFillRepo.insert({ runId, side: 'sell', shares: 2, price: 500_000n, fee: 3, filledOn: '2026-11-03', source: 'manual' })
    const ids = await repos.vrPendingRepo.insertCapture(
      [pendingRow(runId, 900_005, identity), pendingRow(runId, 900_005, { shares: 4 })],
      [
        { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'buy', pendingIndex: 1, updates: true },
        { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'sell', fillId: bookedId },
        { captureId: 900_005, runId, filledOn: '2026-11-04', side: 'buy', pendingId: 9_999 },
      ],
    )
    expect(ids).toHaveLength(2)
    expect(await repos.vrCaptureShownRepo.listForRun(runId)).toEqual([
      { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'buy', fillId: null, pendingId: ids[1]!, updates: true },
      { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'sell', fillId: bookedId, pendingId: null, updates: false },
      { captureId: 900_005, runId, filledOn: '2026-11-04', side: 'buy', fillId: null, pendingId: 9_999, updates: false },
    ])
    expect((await repos.vrPendingRepo.listForRun(runId)).map((p) => p.id)).toEqual(ids)
  })

  test('insertCapture is atomic: a failing shown insert leaves no waiting row, and a bad index too', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const shown = { captureId: 900_006, runId, filledOn: '2026-11-03', side: 'buy' as const, pendingIndex: 0 }
    await expect(repos.vrPendingRepo.insertCapture([pendingRow(runId, 900_006)], [{ ...shown, side: null as unknown as 'buy' }])).rejects.toThrow()
    expect(await repos.vrPendingRepo.listForRun(runId)).toEqual([])
    expect(await repos.vrCaptureShownRepo.listForRun(runId)).toEqual([])
    await expect(repos.vrPendingRepo.insertCapture([pendingRow(runId, 900_006)], [{ ...shown, pendingIndex: 1 }])).rejects.toThrow()
    expect(await repos.vrPendingRepo.listForRun(runId)).toEqual([])
    expect(await repos.vrPendingRepo.insertCapture([], [])).toEqual([])
  })

  test('vrCaptureShownRepo lists a run from a date on, run-scoped, and insertMany of none is a no-op', async () => {
    const a = await repos.vrRunRepo.create(newVr())
    const b = await repos.vrRunRepo.create(newVr())
    const rec = (runId: number, filledOn: string, fillId: number) => ({ captureId: 900_001, runId, filledOn, side: 'buy' as const, fillId })
    await repos.vrCaptureShownRepo.insertMany([])
    await repos.vrCaptureShownRepo.insertMany([rec(a, '2026-11-09', 1), rec(a, '2026-11-02', 2), rec(a, '2026-11-05', 3), rec(b, '2026-11-09', 4)])
    expect((await repos.vrCaptureShownRepo.listForRun(a)).map((r) => r.fillId)).toEqual([2, 3, 1])
    expect((await repos.vrCaptureShownRepo.listForRun(a, '2026-11-05')).map((r) => r.fillId)).toEqual([3, 1])
    expect((await repos.vrCaptureShownRepo.listForRun(a, '2026-11-10'))).toEqual([])
    expect((await repos.vrCaptureShownRepo.listForRun(b)).map((r) => r.fillId)).toEqual([4])
  })
})
