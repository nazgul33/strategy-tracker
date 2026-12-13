import { describe, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { fillManyRepoCases, type FillManyRepos } from './ib-fill-many-repo-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('ib insertMany (real repos)', () => {
  let repos: FillManyRepos
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  fillManyRepoCases('real insertMany', async () => repos)
})
