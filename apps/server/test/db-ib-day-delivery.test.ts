import { describe, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { dayDeliveryCases } from './ib-day-delivery-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: the delivery of a daily log row', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const newRun = () => {
    const u = `${Date.now()}${seq++}`
    return repos.ibRunRepo.create({
      ticker: 'D' + u.slice(-10), name: 'ib-delivery-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }

  dayDeliveryCases(async () => ({ repo: repos.ibDayLogRepo, runId: await newRun() }))
})
