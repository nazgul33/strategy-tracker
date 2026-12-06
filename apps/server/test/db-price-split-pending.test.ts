import { describe, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { splitPendingCases, type SplitPendingHarness } from './price-split-pending-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price_split_pending on the real repos', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  // the table stamps whole seconds
  const harness = async (): Promise<SplitPendingHarness> => ({
    priceSplitPendingRepo: repos.priceSplitPendingRepo,
    ticker: () => 'PN' + `${Date.now()}${seq++}`.slice(-10),
    tick: () => Bun.sleep(1_100),
  })

  splitPendingCases('real price_split_pending', harness)
})
