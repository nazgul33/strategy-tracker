import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewVrPending, NewVrRun } from '../src/domain/vr/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: insertCapture shown-record guards', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const newVr = (): NewVrRun => {
    const u = `${Date.now()}${Math.floor(Math.random() * 1000)}`
    return {
      ticker: 'G' + u.slice(-10), name: 'vrg-' + u, costPpm: 25, g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000,
      cycleDepositCents: 0, initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02',
    }
  }
  const row = (runId: number): NewVrPending =>
    ({ runId, captureId: 900_101, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null })

  test('a non-integer pendingIndex and a record with neither id write nothing', async () => {
    const runId = await repos.vrRunRepo.create(newVr())
    const shown = { captureId: 900_101, runId, filledOn: '2026-11-03', side: 'buy' as const }
    await expect(repos.vrPendingRepo.insertCapture([row(runId)], [{ ...shown, pendingIndex: 0.5 }])).rejects.toThrow('pendingIndex')
    await expect(repos.vrPendingRepo.insertCapture([row(runId)], [{ ...shown, pendingIndex: 0 }, shown])).rejects.toThrow('fillId')
    await expect(repos.vrPendingRepo.insertCapture([], [{ ...shown, fillId: null, pendingId: null }])).rejects.toThrow('fillId')
    expect(await repos.vrPendingRepo.listForRun(runId)).toEqual([])
    expect(await repos.vrCaptureShownRepo.listForRun(runId)).toEqual([])
  })
})
