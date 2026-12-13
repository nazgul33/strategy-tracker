import { describe, test, expect, beforeAll } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { IbNameTakenError, type NewIbCycle, type NewIbRun } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: infinite buying repositories', () => {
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
  const count = async (table: 'ib_runs' | 'ib_cycles') =>
    Number((await selectRows<{ n: number }>(sql.raw(`SELECT COUNT(*) AS n FROM ${table}`)))[0]!.n)

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const mrRun = () => repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M' + uniq().slice(-10), name: 'mr-' + uniq(), poolCents: 1000, costPpm: 10 })
  const newIb = (over: Partial<NewIbRun> = {}): NewIbRun => {
    const u = uniq()
    return {
      ticker: 'I' + u.slice(-10), name: 'ib-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 30, poolCents: 2_000_000, volatilityPpm: 180_000, compounding: true, takeProfitPpm: 120_000, takeProfitType: 'loc',
      acceptancePpm: 250_000, firstBigPpm: 90_000, midBigPpm: 140_000, ladderCoverPpm: 280_000, ladderMaxRows: 25, ...over,
    }
  }
  const newCycle = (runId: number, seq: number, over: Partial<NewIbCycle> = {}): NewIbCycle => ({
    runId, seq, startDate: '2026-12-01', poolCents: 1_500_000, surplusCents: 4_000, splits: 20, volatilityPpm: 100_000, costPpm: 7, openFillId: 0, ...over,
  })

  test('create writes the run, its settings and cycle 1 in one go', async () => {
    const input = newIb()
    const id = await repos.ibRunRepo.create(input)
    const row = (await repos.ibRunRepo.get(id))!
    expect(row).toMatchObject({
      id, strategyKey: 'infinite-buying', ticker: input.ticker, name: input.name, costPpm: 25, status: 'active', holdReason: null,
      splits: 30, poolCents: 2_000_000, volatilityPpm: 180_000, compounding: true, takeProfitPpm: 120_000, takeProfitType: 'loc',
      acceptancePpm: 250_000, firstBigPpm: 90_000, midBigPpm: 140_000, ladderCoverPpm: 280_000, ladderMaxRows: 25,
    })
    expect(Object.keys(row).sort()).toEqual([
      'acceptancePpm', 'assumeFrom', 'closedOn', 'compounding', 'costPpm', 'createdAt', 'firstBigPpm', 'holdReason', 'id', 'ladderCoverPpm', 'ladderMaxRows',
      'midBigPpm', 'name', 'poolCents', 'reverseAboveTenths', 'reverseOnPrice', 'splits', 'status', 'strategyKey', 'takeProfitPpm', 'takeProfitType', 'ticker', 'volatilityPpm',
    ])
    expect(await repos.ibCycleRepo.listForRun(id)).toHaveLength(1)
    expect(await repos.ibCycleRepo.latest(id)).toMatchObject({
      runId: id, seq: 1, startDate: '2026-11-02', poolCents: 2_000_000, surplusCents: 0, splits: 30, volatilityPpm: 180_000, costPpm: 25, openFillId: 0,
    })
    expect(await selectRows(sql`SELECT strategy_key FROM strategy_runs WHERE id = ${id}`)).toEqual([{ strategy_key: 'infinite-buying' }])
    expect((await repos.ibRunRepo.list()).filter((r) => r.id === id)).toHaveLength(1)
  })

  test('a created run assumes from its start date', async () => {
    const id = await repos.ibRunRepo.create(newIb({ startDate: '2026-11-05' }))
    expect((await repos.ibRunRepo.get(id))!.assumeFrom).toBe('2026-11-05')
    expect((await repos.ibRunRepo.list()).find((r) => r.id === id)!.assumeFrom).toBe('2026-11-05')
  })

  test('a run stored before the migration (assume_from null) reads back as null', async () => {
    const id = await repos.ibRunRepo.create(newIb())
    await db.execute(sql`UPDATE ib_runs SET assume_from = NULL WHERE run_id = ${id}`)
    expect((await repos.ibRunRepo.get(id))!.assumeFrom).toBeNull()
    expect((await repos.ibRunRepo.list()).find((r) => r.id === id)!.assumeFrom).toBeNull()
  })

  test('a taken name is refused and leaves nothing behind', async () => {
    const input = newIb()
    await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M' + uniq().slice(-10), name: input.name, poolCents: 1000, costPpm: 10 })
    const runsBefore = await count('ib_runs')
    const cyclesBefore = await count('ib_cycles')
    await expect(repos.ibRunRepo.create(input)).rejects.toBeInstanceOf(IbNameTakenError)
    expect(await count('ib_runs')).toBe(runsBefore)
    expect(await count('ib_cycles')).toBe(cyclesBefore)
    const dup = newIb()
    await repos.ibRunRepo.create(dup)
    await expect(repos.ibRunRepo.create({ ...newIb(), name: dup.name })).rejects.toBeInstanceOf(IbNameTakenError)
  })

  test('each strategy sees only its own runs', async () => {
    const mrId = await mrRun()
    const vrId = await repos.vrRunRepo.create({
      ticker: 'V' + uniq().slice(-10), name: 'vr-' + uniq(), costPpm: 10, g: 10, formula: 'basic', bandPpm: 150_000, spendLimitPpm: 500_000,
      cycleDepositCents: 0, initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02',
    })
    const ibId = await repos.ibRunRepo.create(newIb())
    expect(await repos.ibRunRepo.get(mrId)).toBeNull()
    expect(await repos.ibRunRepo.get(vrId)).toBeNull()
    expect((await repos.ibRunRepo.list()).some((r) => r.id === mrId || r.id === vrId)).toBe(false)
    expect(await repos.runRepo.get(ibId)).toBeNull()
    expect((await repos.runRepo.list()).some((r) => r.id === ibId)).toBe(false)
    expect(await repos.vrRunRepo.get(ibId)).toBeNull()
    expect((await repos.vrRunRepo.list()).some((r) => r.id === ibId)).toBe(false)
    const all = (await repos.sharedRunRepo.getMany([ibId, vrId, mrId])).sort((a, b) => a.id - b.id)
    expect(all.map((r) => [r.id, r.strategyKey])).toEqual([[mrId, 'mean-reversion'], [vrId, 'value-rebalancing'], [ibId, 'infinite-buying']])
    const ids = (await repos.ibRunRepo.list()).map((r) => r.id)
    expect(ids).toEqual([...ids].sort((a, b) => a - b))
  })

  test('updateStatus leaves an MR run alone and writes holdReason with the status', async () => {
    const mrId = await mrRun()
    const ibId = await repos.ibRunRepo.create(newIb())
    await repos.ibRunRepo.updateStatus(mrId, 'paused', 'split-suspected')
    expect((await repos.runRepo.get(mrId))!.status).toBe('active')
    await repos.ibRunRepo.updateStatus(ibId, 'paused', 'split-suspected')
    expect(await repos.ibRunRepo.get(ibId)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    await repos.ibRunRepo.updateStatus(ibId, 'active', null)
    expect(await repos.ibRunRepo.get(ibId)).toMatchObject({ status: 'active', holdReason: null })
  })

  test('updateSettings round-trips every setting and the cost, and writes only the latest cycle', async () => {
    const ibId = await repos.ibRunRepo.create(newIb())
    await repos.ibCycleRepo.open(newCycle(ibId, 2, { costPpm: 25 }))
    await repos.ibRunRepo.updateSettings(ibId, {
      splits: 20, poolCents: 3_000_000, volatilityPpm: 90_000, compounding: false, takeProfitPpm: 200_000, takeProfitType: 'normal',
      acceptancePpm: 310_000, firstBigPpm: 110_000, midBigPpm: 160_000, ladderCoverPpm: 320_000, ladderMaxRows: 12,
    }, 40)
    expect(await repos.ibRunRepo.get(ibId)).toMatchObject({
      costPpm: 40, splits: 20, poolCents: 3_000_000, volatilityPpm: 90_000, compounding: false, takeProfitPpm: 200_000, takeProfitType: 'normal',
      acceptancePpm: 310_000, firstBigPpm: 110_000, midBigPpm: 160_000, ladderCoverPpm: 320_000, ladderMaxRows: 12,
    })
    const cycles = await repos.ibCycleRepo.listForRun(ibId)
    expect(cycles.map((c) => [c.seq, c.costPpm])).toEqual([[1, 25], [2, 40]])
    expect(cycles[1]).toMatchObject({ splits: 20, poolCents: 1_500_000, volatilityPpm: 100_000 })
    expect(cycles[0]).toMatchObject({ splits: 30, poolCents: 2_000_000, volatilityPpm: 180_000 })
    expect(await selectRows(sql`SELECT cost_ppm FROM strategy_runs WHERE id = ${ibId}`)).toEqual([{ cost_ppm: 40 }])
  })

  test('updateSettings with the latest cycle ended changes the run\'s cost and leaves every cycle\'s', async () => {
    const ibId = await repos.ibRunRepo.create(newIb())
    await repos.ibCycleRepo.open(newCycle(ibId, 2, { costPpm: 7 }))
    await repos.ibRunRepo.updateSettings(ibId, (await repos.ibRunRepo.get(ibId))!, 40, undefined, true)
    expect((await repos.ibCycleRepo.listForRun(ibId)).map((c) => [c.seq, c.costPpm])).toEqual([[1, 25], [2, 7]])
    expect(await selectRows(sql`SELECT cost_ppm FROM strategy_runs WHERE id = ${ibId}`)).toEqual([{ cost_ppm: 40 }])
  })

  test('cycles: open rejects a duplicate (runId, seq); reads order by seq; openFillId round-trips', async () => {
    const ibId = await repos.ibRunRepo.create(newIb())
    const third = await repos.ibCycleRepo.open(newCycle(ibId, 3, { openFillId: 4_321 }))
    const second = await repos.ibCycleRepo.open(newCycle(ibId, 2))
    await expect(repos.ibCycleRepo.open(newCycle(ibId, 2))).rejects.toThrow()
    expect((await repos.ibCycleRepo.listForRun(ibId)).map((c) => c.seq)).toEqual([1, 2, 3])
    expect(await repos.ibCycleRepo.latest(ibId)).toMatchObject({ id: third, seq: 3, openFillId: 4_321, surplusCents: 4_000, splits: 20 })
    expect(second).not.toBe(third)
  })

  test('fills are run-scoped and listed by date, then id', async () => {
    const a = await repos.ibRunRepo.create(newIb())
    const b = await repos.ibRunRepo.create(newIb())
    const fill = (runId: number, filledOn: string, shares: number) =>
      ({ runId, side: 'buy' as const, shares, price: 500_000n, fee: 3, filledOn, source: 'manual' as const, orderKind: 'loc' as string | null, orderPrice: null })
    const late = await repos.ibFillRepo.insert(fill(a, '2026-11-09', 1))
    const early1 = await repos.ibFillRepo.insert(fill(a, '2026-11-03', 2))
    const early2 = await repos.ibFillRepo.insert({ ...fill(a, '2026-11-03', 3), orderKind: null })
    expect((await repos.ibFillRepo.listForRun(a)).map((f) => f.id)).toEqual([early1, early2, late])
    expect(await repos.ibFillRepo.get(b, late)).toBeNull()
    expect((await repos.ibFillRepo.get(a, late))!).toMatchObject({ price: 500_000n, orderKind: 'loc' })
    expect((await repos.ibFillRepo.get(a, early2))!.orderKind).toBeNull()

    const before = await repos.ibFillRepo.listForRun(a)
    await repos.ibFillRepo.update(b, early1, { side: 'sell', shares: 99, price: 1n, fee: 9, filledOn: '2026-12-01', orderKind: null })
    await repos.ibFillRepo.deleteById(b, early1)
    expect(await repos.ibFillRepo.listForRun(a)).toEqual(before)

    await repos.ibFillRepo.update(a, early1, { side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10', orderKind: 'limit' })
    expect(await repos.ibFillRepo.get(a, early1)).toMatchObject({ side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10', source: 'manual', orderKind: 'limit' })
    await repos.ibFillRepo.deleteById(a, early2)
    expect((await repos.ibFillRepo.listForRun(a)).map((f) => f.id)).toEqual([late, early1])
  })

  test('a fill keeps its source and order price, and an edit changes the source of an assumed fill to manual and the order price never', async () => {
    const a = await repos.ibRunRepo.create(newIb())
    const base = { runId: a, side: 'buy' as const, shares: 2, price: 500_000n, fee: 3, filledOn: '2026-11-03' }
    const assumed = await repos.ibFillRepo.insert({ ...base, source: 'assumed', orderKind: 'loc', orderPrice: 512_300n })
    const typed = await repos.ibFillRepo.insert({ ...base, shares: 3, source: 'manual', orderKind: null, orderPrice: null })
    expect(await repos.ibFillRepo.get(a, assumed)).toMatchObject({ source: 'assumed', orderKind: 'loc', orderPrice: 512_300n })
    expect(await repos.ibFillRepo.get(a, typed)).toMatchObject({ source: 'manual', orderPrice: null })
    await repos.ibFillRepo.update(a, assumed, { side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10', orderKind: 'limit' })
    expect(await repos.ibFillRepo.get(a, assumed)).toMatchObject({ side: 'sell', shares: 4, price: 600_000n, source: 'manual', orderKind: 'limit', orderPrice: 512_300n })
    expect((await repos.ibFillRepo.listForRun(a)).map((x) => [x.id, x.source, x.orderPrice])).toEqual([[typed, 'manual', null], [assumed, 'manual', 512_300n]])
  })

  test('corrections are run-scoped and listed by effective date, then id', async () => {
    const a = await repos.ibRunRepo.create(newIb())
    const b = await repos.ibRunRepo.create(newIb())
    const base = { ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null }
    const late = await repos.ibCorrectionRepo.insert({ ...base, runId: a, kind: 'cash', effectiveOn: '2026-11-20', amountCents: -500, note: 'fee refund' })
    const early1 = await repos.ibCorrectionRepo.insert({ ...base, runId: a, kind: 'split', effectiveOn: '2026-11-05', ratioNum: 2, ratioDen: 1 })
    const early2 = await repos.ibCorrectionRepo.insert({ ...base, runId: a, kind: 'manual', effectiveOn: '2026-11-05', shares: 10, avgPrice: 453_100n })
    await repos.ibCorrectionRepo.insert({ ...base, runId: b, kind: 'none', effectiveOn: '2026-11-01' })
    const rows = await repos.ibCorrectionRepo.listForRun(a)
    expect(rows.map((r) => r.id)).toEqual([early1, early2, late])
    expect(rows[0]).toMatchObject({ kind: 'split', ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null })
    expect(rows[1]).toMatchObject({ kind: 'manual', shares: 10, avgPrice: 453_100n })
    expect(rows[2]).toMatchObject({ kind: 'cash', amountCents: -500, note: 'fee refund' })
    expect(await repos.ibCorrectionRepo.listForRun(b)).toHaveLength(1)
  })

  test('deleteById removes one correction of the run and nothing of another run', async () => {
    const a = await repos.ibRunRepo.create(newIb())
    const b = await repos.ibRunRepo.create(newIb())
    const none = { kind: 'none' as const, effectiveOn: '2026-11-05', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null }
    const kept = await repos.ibCorrectionRepo.insert({ ...none, runId: a })
    const gone = await repos.ibCorrectionRepo.insert({ ...none, runId: a, kind: 'split', ratioNum: 2, ratioDen: 1 })
    const foreign = await repos.ibCorrectionRepo.insert({ ...none, runId: b })
    await repos.ibCorrectionRepo.deleteById(b, gone)
    await repos.ibCorrectionRepo.deleteById(a, foreign)
    expect((await repos.ibCorrectionRepo.listForRun(a)).map((r) => r.id)).toEqual([kept, gone])
    expect((await repos.ibCorrectionRepo.listForRun(b)).map((r) => r.id)).toEqual([foreign])
    await repos.ibCorrectionRepo.deleteById(a, gone)
    await repos.ibCorrectionRepo.deleteById(a, gone)
    expect((await repos.ibCorrectionRepo.listForRun(a)).map((r) => r.id)).toEqual([kept])
    expect((await repos.ibCorrectionRepo.listForRun(b)).map((r) => r.id)).toEqual([foreign])
  })

  test('holds are listed by from date, then id; closeOpen closes only open rows of the run and counts them', async () => {
    const a = await repos.ibRunRepo.create(newIb())
    const b = await repos.ibRunRepo.create(newIb())
    const closed = await repos.ibHoldRepo.insert({ runId: a, fromDate: '2026-11-02', toDate: '2026-11-04', reason: 'owner' })
    const late = await repos.ibHoldRepo.insert({ runId: a, fromDate: '2026-11-20', toDate: null, reason: 'split-suspected' })
    const early = await repos.ibHoldRepo.insert({ runId: a, fromDate: '2026-11-10', toDate: null, reason: 'no-data' })
    const foreign = await repos.ibHoldRepo.insert({ runId: b, fromDate: '2026-11-10', toDate: null, reason: 'owner' })
    expect((await repos.ibHoldRepo.listForRun(a)).map((h) => h.id)).toEqual([closed, early, late])
    expect(await repos.ibHoldRepo.closeOpen(a, '2026-11-25')).toBe(2)
    expect(await repos.ibHoldRepo.closeOpen(a, '2026-11-26')).toBe(0)
    const rows = await repos.ibHoldRepo.listForRun(a)
    expect(rows.map((h) => h.toDate)).toEqual(['2026-11-04', '2026-11-25', '2026-11-25'])
    expect(rows.map((h) => h.reason)).toEqual(['owner', 'no-data', 'split-suspected'])
    expect((await repos.ibHoldRepo.listForRun(b)).find((h) => h.id === foreign)!.toDate).toBeNull()
  })

  test('reference prices: insertIfAbsent keeps the first row and upper-cases the ticker', async () => {
    const ticker = ('r' + uniq().slice(-9)).toLowerCase()
    const first = await repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: '2026-11-10', price: 451_500n, source: 'premarket' })
    const second = await repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: '2026-11-10', price: 999_999n, source: 'premarket' })
    const want = { ticker: ticker.toUpperCase(), tradeDate: '2026-11-10', price: 451_500n, source: 'premarket' as const }
    expect(first).toEqual({ row: want, inserted: true })
    expect(second).toEqual({ row: want, inserted: false })
    expect(await repos.ibRefPriceRepo.get(ticker, '2026-11-10')).toEqual(want)
    expect(await repos.ibRefPriceRepo.get(ticker, '2026-11-11')).toBeNull()
    expect(await selectRows(sql`SELECT ticker FROM ib_reference_prices WHERE ticker = ${ticker.toUpperCase()}`)).toEqual([{ ticker: ticker.toUpperCase() }])
  })

  test('reference prices: two inserts at once: one row, exactly one inserted', async () => {
    const ticker = ('q' + uniq().slice(-9)).toLowerCase()
    const [a, b] = await Promise.all([
      repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: '2026-11-10', price: 1n, source: 'premarket' }),
      repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: '2026-11-10', price: 2n, source: 'premarket' }),
    ])
    expect(a.row).toEqual(b.row)
    expect([a.inserted, b.inserted].sort()).toEqual([false, true])
    expect(await selectRows(sql`SELECT ticker FROM ib_reference_prices WHERE ticker = ${ticker.toUpperCase()}`)).toHaveLength(1)
  })

  test('day logs honour kinds and are run-scoped', async () => {
    const a = await repos.ibRunRepo.create(newIb())
    const b = await repos.ibRunRepo.create(newIb())
    const log = (runId: number, tradeDate: string, kind: 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused') =>
      repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: '{"s":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })
    await log(a, '2026-11-02', 'morning')
    const l2 = await log(a, '2026-11-03', 'provisional')
    const l3 = await log(a, '2026-11-03', 'morning')
    const l4 = await log(a, '2026-11-03', 'resend')
    const l5 = await log(a, '2026-11-04', 'skipped')
    const foreign = await log(b, '2026-11-03', 'morning')
    expect((await repos.ibDayLogRepo.listForDate(a, '2026-11-03')).map((r) => r.id)).toEqual([l2, l3, l4])
    expect((await repos.ibDayLogRepo.listForDate(a, '2026-11-04'))[0]).toMatchObject({ id: l5, runId: a, tradeDate: '2026-11-04', kind: 'skipped', stateJson: '{"s":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })
    expect((await repos.ibDayLogRepo.latestForDate(a, '2026-11-03', ['morning', 'resend']))!.id).toBe(l4)
    expect((await repos.ibDayLogRepo.latestForDate(a, '2026-11-03', ['morning']))!.id).toBe(l3)
    expect((await repos.ibDayLogRepo.latestForDate(a, '2026-11-03', ['provisional']))!.id).toBe(l2)
    expect(await repos.ibDayLogRepo.latestForDate(a, '2026-11-03', ['paused'])).toBeNull()
    expect(await repos.ibDayLogRepo.latestForDate(a, '2026-11-03', [])).toBeNull()
    expect((await repos.ibDayLogRepo.get(a, l3))!.id).toBe(l3)
    expect(await repos.ibDayLogRepo.get(a, foreign)).toBeNull()
  })

  test('listSent answers morning and resend rows from the day on, oldest first, and no provisional, skipped or paused row', async () => {
    const a = await repos.ibRunRepo.create(newIb())
    const b = await repos.ibRunRepo.create(newIb())
    const log = (runId: number, tradeDate: string, kind: 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused') =>
      repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: '{}', ordersJson: '[{"o":1}]', explainJson: '[]', engineVersion: 3 })
    await log(a, '2026-11-02', 'morning')
    const m3 = await log(a, '2026-11-03', 'morning')
    await log(a, '2026-11-04', 'provisional')
    const m5 = await log(a, '2026-11-05', 'morning')
    await log(a, '2026-11-06', 'skipped')
    await log(a, '2026-11-09', 'paused')
    const r3 = await log(a, '2026-11-03', 'resend')
    await log(b, '2026-11-03', 'morning')
    const rows = await repos.ibDayLogRepo.listSent(a, '2026-11-03')
    expect(rows.map((r) => [r.id, r.tradeDate])).toEqual([[m3, '2026-11-03'], [m5, '2026-11-05'], [r3, '2026-11-03']])
    // Only what the assumption reads: the state and the explanation stay in the database.
    expect(rows[0]).toEqual({ id: m3, tradeDate: '2026-11-03', ordersJson: '[{"o":1}]', cycleSeq: null, sentAt: rows[0]!.sentAt, delivery: null })
    expect(Number.isInteger(rows[0]!.sentAt)).toBe(true)
    expect(await repos.ibDayLogRepo.listSent(a, '2026-11-06')).toEqual([])
  })
})
