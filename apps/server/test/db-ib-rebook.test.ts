import { describe, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { rebookRepoCases, type RebookRepos } from './ib-rebook-repo-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('ib rebook (real repos)', () => {
  let repos: RebookRepos
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  rebookRepoCases('real rebook', async () => repos)
})
