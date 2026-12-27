import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewVrPending, NewVrRun } from '../src/domain/vr/repo-types'
import { NO_RECORD } from './decision-fakes'

describeIf('db integration: value rebalancing identity and shown records', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const newVr = (over: Partial<NewVrRun> = {}): NewVrRun => {
    const u = uniq()
    return {
      ticker: 'V' + u.slice(-10), name: 'vri-' + u, costPpm: 25,
      g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 12_300,
      initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02', ...over,
    }
  }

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

    const [booked] = await repos.vrPendingRepo.writeDay({ runId, confirm: [{ rowId: a!, fill: { ...fill, ...identity }, record: NO_RECORD }], deleteFillIds: [], clear: [], stamp: [] })
    expect(await repos.vrFillRepo.get(runId, booked!)).toMatchObject(identity)
  })

  test('insertCapture writes the rows and the shown records together, a shown record pointing at a row by its index', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const bookedId = await repos.vrFillRepo.insert({ runId, side: 'sell', shares: 2, price: 500_000n, fee: 3, filledOn: '2026-11-03', source: 'manual' })
    const ids = await repos.vrPendingRepo.insertCapture(
      [pendingRow(runId, 900_005, identity), pendingRow(runId, 900_005, { shares: 4 })],
      [
        { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'buy', pendingIndex: 1, updates: false },
        { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'sell', fillId: bookedId, updates: true },
        { captureId: 900_005, runId, filledOn: '2026-11-04', side: 'buy', pendingId: 9_999 },
      ],
    )
    expect(ids).toHaveLength(2)
    expect(await repos.vrCaptureShownRepo.listForRun(runId)).toEqual([
      { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'buy', fillId: null, pendingId: ids[1]!, updates: false },
      { captureId: 900_005, runId, filledOn: '2026-11-03', side: 'sell', fillId: bookedId, pendingId: null, updates: true },
      { captureId: 900_005, runId, filledOn: '2026-11-04', side: 'buy', fillId: null, pendingId: 9_999, updates: false },
    ])
    expect((await repos.vrPendingRepo.listForRun(runId)).map((p) => p.id)).toEqual(ids)
  })

  test('insertCapture is atomic: a shown record that cannot be written or placed leaves no waiting row and no record', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const shown = { captureId: 900_006, runId, filledOn: '2026-11-03', side: 'buy' as const }
    const rows = [pendingRow(runId, 900_006)]
    await expect(repos.vrPendingRepo.insertCapture(rows, [{ ...shown, side: null as unknown as 'buy', pendingIndex: 0 }])).rejects.toThrow()
    await expect(repos.vrPendingRepo.insertCapture(rows, [{ ...shown, pendingIndex: 1 }])).rejects.toThrow('pendingIndex')
    await expect(repos.vrPendingRepo.insertCapture(rows, [{ ...shown, pendingIndex: 0.5 }])).rejects.toThrow('pendingIndex')
    await expect(repos.vrPendingRepo.insertCapture(rows, [{ ...shown, pendingIndex: 0 }, shown])).rejects.toThrow('fillId')
    await expect(repos.vrPendingRepo.insertCapture([], [{ ...shown, fillId: null, pendingId: null }])).rejects.toThrow('fillId')
    expect(await repos.vrPendingRepo.listForRun(runId)).toEqual([])
    expect(await repos.vrCaptureShownRepo.listForRun(runId)).toEqual([])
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
