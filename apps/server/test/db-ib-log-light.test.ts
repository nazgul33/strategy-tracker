import { describe, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { logLightCases } from './ib-log-light-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: the light rows and a day\'s rows of the daily log', () => {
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
      ticker: 'L' + u.slice(-10), name: 'ib-light-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }

  logLightCases(async () => ({ repo: repos.ibDayLogRepo, runId: await newRun(), otherRunId: await newRun() }))
})
