import { beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { recordSplit } from './price-seed'
import { settleRepoCases, type SettleRepos } from './ib-settle-repo-cases'

describeIf('ib settle records (real repos)', () => {
  let repos: SettleRepos
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    const real = getRepos(db)
    repos = { ...real, priceSplitRepo: { ...real.priceSplitRepo, record: (split, bars) => recordSplit(db, split, bars) } }
  })

  settleRepoCases('real settle records', async () => repos)
})
