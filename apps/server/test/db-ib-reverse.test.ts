import { describe, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { reverseRepoCases, type ReverseRepos } from './ib-reverse-repo-cases'
import { reversePriceRepoCases } from './ib-reverse-repo-cases-price'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('ib reverse threshold repositories (real repos)', () => {
  let repos: ReverseRepos
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  reverseRepoCases(async () => repos)
  reversePriceRepoCases(async () => repos)
})
