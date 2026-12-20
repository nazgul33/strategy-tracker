import { beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { fillManyRepoCases, type FillManyRepos } from './ib-fill-many-repo-cases'

describeIf('ib insertMany (real repos)', () => {
  let repos: FillManyRepos
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  fillManyRepoCases('real insertMany', async () => repos)
})
