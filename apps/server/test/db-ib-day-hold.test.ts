import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { freshRunIds } from './fresh-run-ids'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('ib day hold (real repos)', () => {
  let repos: ReturnType<typeof getRepos>
  let nextRun: () => number
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    nextRun = await freshRunIds(db)
  })

  test('removeDayHold deletes only the no-data rows of that run and from_date', async () => {
    const a = nextRun()
    const b = nextRun()
    const day = '2026-12-08'
    const insert = (runId: number, fromDate: string, reason: 'no-data' | 'owner') => repos.ibHoldRepo.insert({ runId, fromDate, toDate: null, reason })
    const dayHold = await insert(a, day, 'no-data')
    const earlier = await insert(a, '2026-12-07', 'no-data')
    const owner = await insert(a, day, 'owner')
    const other = await insert(b, day, 'no-data')

    expect(await repos.ibHoldRepo.removeDayHold(a, day)).toBe(1)
    const left = (await repos.ibHoldRepo.listForRun(a)).map((h) => h.id)
    expect(left).toEqual([earlier, owner])
    expect(left).not.toContain(dayHold)
    expect((await repos.ibHoldRepo.listForRun(b)).map((h) => h.id)).toEqual([other])
    expect(await repos.ibHoldRepo.removeDayHold(a, day)).toBe(0)
  })
})
