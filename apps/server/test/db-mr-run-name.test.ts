import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { MrNameTakenError } from '../src/domain/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('mr run name (db)', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  test('a taken name is refused as MrNameTakenError and leaves no run behind', async () => {
    const stamp = Date.now()
    const name = `mr-name-${stamp}`
    await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: `N${stamp}`, name, poolCents: 1000, costPpm: 10 })
    const before = (await repos.runRepo.list()).length
    await expect(repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: `N2${stamp}`, name, poolCents: 1000, costPpm: 10 })).rejects.toBeInstanceOf(MrNameTakenError)
    expect((await repos.runRepo.list()).length).toBe(before)
  })
})
