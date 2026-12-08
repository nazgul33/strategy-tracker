import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewIbRun } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: ib_runs.closed_on', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const newIb = (): NewIbRun => {
    const u = `${Date.now()}${seq++}`
    return {
      ticker: 'I' + u.slice(-10), name: 'ibc-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 30, poolCents: 2_000_000, volatilityPpm: 180_000, compounding: true, takeProfitPpm: 120_000, takeProfitType: 'loc',
      acceptancePpm: 250_000, firstBigPpm: 90_000, midBigPpm: 140_000, ladderCoverPpm: 280_000, ladderMaxRows: 25,
    }
  }

  test('updateStatus to closed writes the date once; a second close keeps it; another status never writes it', async () => {
    const id = await repos.ibRunRepo.create(newIb())
    expect((await repos.ibRunRepo.get(id))!.closedOn).toBeNull()
    await repos.ibRunRepo.updateStatus(id, 'closed', null, '2026-12-01')
    expect((await repos.ibRunRepo.get(id))!.closedOn).toBe('2026-12-01')
    await repos.ibRunRepo.updateStatus(id, 'closed', null, '2026-12-05')
    expect((await repos.ibRunRepo.get(id))!.closedOn).toBe('2026-12-01')
    expect((await repos.ibRunRepo.list()).find((r) => r.id === id)!.closedOn).toBe('2026-12-01')

    const other = await repos.ibRunRepo.create(newIb())
    await repos.ibRunRepo.updateStatus(other, 'paused', null)
    await repos.ibRunRepo.updateStatus(other, 'active', null, '2026-12-05')
    expect((await repos.ibRunRepo.get(other))!.closedOn).toBeNull()
    await repos.ibRunRepo.updateStatus(other, 'closed', null)
    expect((await repos.ibRunRepo.get(other))!.closedOn).toBeNull()
  })
})
