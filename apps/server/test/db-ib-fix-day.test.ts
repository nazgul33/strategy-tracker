import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { fixDay } from '../src/domain/ib/fix-day'
import type { IbPlanDeps } from '../src/domain/ib/runs'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, ibRunInput } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

describeIf('db integration: ib fix day', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  test('two fixes of one day at once write one set of parts and one message row', async () => {
    const ticker = 'FIXDAY'
    const runId = await repos.ibRunRepo.create(ibRunInput(ticker, `fix-day-${Math.random()}`))
    await repos.priceHistoryRepo.upsertClose({ ticker, tradeDate: IB_PREV, close: 100_000n })
    await repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') })
    const deps = (): IbPlanDeps => ({ repos, now: nyNow(IB_TODAY, '04:30') })
    const out = await Promise.all([fixDay(runId, IB_TODAY, () => 'en', deps()), fixDay(runId, IB_TODAY, () => 'en', deps())])
    expect(out.map((r) => r.outcome).sort()).toEqual(['already', 'fixed'])
    for (const r of out) if (r.outcome === 'fixed') r.turn.done()
    expect(await repos.ibDayPlanRepo.forDates(runId, [IB_TODAY])).toHaveLength(2)
    expect(await repos.ibDayLogRepo.listForDate(runId, IB_TODAY)).toMatchObject([{ kind: 'morning', parts: 'both' }])
  })
})
