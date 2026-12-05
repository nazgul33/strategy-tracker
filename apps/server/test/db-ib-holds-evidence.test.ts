import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('ib hold evidence (real repos)', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  test('a hold inserted with evidence reads it back; one without reads the three as null', async () => {
    const runId = 970_000 + Math.floor(Math.random() * 20_000)
    const withEvidence = await repos.ibHoldRepo.insert({
      runId, fromDate: '2026-12-07', toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 1_000_000n, priceAfter: 505_000n,
    })
    const plain = await repos.ibHoldRepo.insert({ runId, fromDate: '2026-12-08', toDate: null, reason: 'owner' })

    const rows = await repos.ibHoldRepo.listForRun(runId)

    expect(rows.find((r) => r.id === withEvidence)).toEqual({
      id: withEvidence, runId, fromDate: '2026-12-07', toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 1_000_000n, priceAfter: 505_000n,
    })
    expect(rows.find((r) => r.id === plain)).toEqual({
      id: plain, runId, fromDate: '2026-12-08', toDate: null, reason: 'owner', splitTrigger: null, priceBefore: null, priceAfter: null,
    })
  })

  test('a notice of the kind split-fraction is kept and found', async () => {
    const runId = 970_000 + Math.floor(Math.random() * 20_000)
    await repos.ibDayNoticeRepo.put(runId, '2026-12-07', 'split-fraction')
    expect(await repos.ibDayNoticeRepo.has(runId, '2026-12-07', 'split-fraction')).toBe(true)
    expect(await repos.ibDayNoticeRepo.has(runId, '2026-12-07', 'take-profit')).toBe(false)
  })
})
