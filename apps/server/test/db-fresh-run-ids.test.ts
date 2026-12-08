import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { ibSettles } from '../src/db/schema'
import { freshRunIds } from './fresh-run-ids'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('freshRunIds (real database)', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  test('answers ids above a run_id a stored row uses', async () => {
    const first = (await freshRunIds(db))()
    await repos.ibHoldRepo.insert({ runId: first + 5, fromDate: '2026-12-08', toDate: null, reason: 'owner' })

    const again = (await freshRunIds(db))()

    expect(again).toBeGreaterThan(first + 5)
  })

  test('answers ids above a cycle_id a stored row uses', async () => {
    const first = (await freshRunIds(db))()
    await db.insert(ibSettles).values({ runId: first, cycleId: first + 5, how: 'assumed', endedCycle: false, fillHighId: 0, correctionHighId: 0 })

    const again = (await freshRunIds(db))()

    expect(again).toBeGreaterThan(first + 5)
  })

  test('hands out distinct ids, one after the other', async () => {
    const next = await freshRunIds(db)
    const a = next(), b = next()
    expect(b).toBe(a + 1)
  })
})
