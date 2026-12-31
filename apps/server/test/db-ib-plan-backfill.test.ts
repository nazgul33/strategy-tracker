import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { storedDaysOf } from '../src/domain/ib/day-plan'
import { backfillDayPlans } from '../src/domain/ib/plan-backfill'
import { ibRunInput } from './ib-day-fixture'
import type { NewIbDayLog } from '../src/domain/ib/repo-types'

const TAKE_PROFIT = '{"side":"sell","type":"limit","kind":"take-profit","price":"115000","shares":8,"remarks":[]}'
const BUY = '{"side":"buy","type":"loc","kind":"main","price":"113400","shares":4,"remarks":[]}'

describeIf('db integration: ib day plan backfill', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  /** A run of its own, and the backfill over its rows only: other suites' rows are left alone. */
  const setup = (runId = Math.floor(Math.random() * 1_000_000_000) + 1) => {
    const own = {
      ibDayLogRepo: { unplanned: async () => (await repos.ibDayLogRepo.unplanned()).filter((r) => r.runId === runId), get: repos.ibDayLogRepo.get, sentForDates: repos.ibDayLogRepo.sentForDates },
      ibDayPlanRepo: repos.ibDayPlanRepo,
    }
    const row = (tradeDate: string, o: Partial<NewIbDayLog> = {}): NewIbDayLog => ({
      runId, tradeDate, kind: 'morning', stateJson: '{"cycleSeq":1,"ref":{"price":"100000","source":"last-close"}}', ordersJson: `[${BUY},${TAKE_PROFIT}]`,
      explainJson: '[]', engineVersion: 6, at: 1_796_650_000, ...o,
    })
    return { runId, own, row }
  }

  test('a sent day gets its two parts from the newest row, once', async () => {
    const { runId, own, row } = setup()
    await repos.ibDayLogRepo.insert(row('2026-12-07'))
    await repos.ibDayLogRepo.insert(row('2026-12-07', { kind: 'resend', at: 1_796_652_000, ordersJson: `[${BUY},${TAKE_PROFIT.replace('115000', '116000')}]` }))
    await repos.ibDayLogRepo.insert(row('2026-12-04', { ordersJson: 'not json', stateJson: '{' }))
    await repos.ibDayLogRepo.insert(row('2026-12-03', { kind: 'skipped' }))
    expect(await backfillDayPlans(own, () => {})).toBe(4)
    expect(await backfillDayPlans(own, () => {})).toBe(0)

    const [limit, close] = await repos.ibDayPlanRepo.full(runId, '2026-12-07')
    expect([limit, close]).toMatchObject([
      { part: 'limit', ordersJson: `[${TAKE_PROFIT.replace('115000', '116000')}]`, cycleSeq: 1, fixedAt: 1_796_652_000, engineVersion: 6, price: { price: 100_000n, source: 'last-close', at: null, candle: null } },
      { part: 'close', ordersJson: `[${BUY}]`, cycleSeq: 1, fixedAt: 1_796_652_000, explainJson: '[]' },
    ])
    const unreadable = await repos.ibDayPlanRepo.full(runId, '2026-12-04')
    expect(unreadable.map((p) => [p.ordersJson, p.cycleSeq, p.price, p.stateJson])).toEqual([['[]', null, null, '{'], ['not json', null, null, '{']])
    expect(storedDaysOf(unreadable)[0]!.orders).toBeNull()
    expect(await repos.ibDayPlanRepo.full(runId, '2026-12-03')).toEqual([])
    expect((await repos.ibDayLogRepo.listForDate(runId, '2026-12-07')).map((r) => r.kind)).toEqual(['morning', 'resend'])
  })

  test('a day sent again with the same orders keeps its first moment on the limit part', async () => {
    const { runId, own, row } = setup()
    await repos.ibDayLogRepo.insert(row('2026-12-07'))
    await repos.ibDayLogRepo.insert(row('2026-12-07', { kind: 'resend', at: 1_796_652_000 }))
    expect(await backfillDayPlans(own, () => {})).toBe(2)
    expect((await repos.ibDayPlanRepo.full(runId, '2026-12-07')).map((p) => [p.part, p.fixedAt])).toEqual([['limit', 1_796_650_000], ['close', 1_796_652_000]])
  })

  test("a closed run's old day gets its parts", async () => {
    const id = await repos.ibRunRepo.create(ibRunInput('BACKFILL', `backfill-${Math.random()}`))
    await repos.ibRunRepo.updateStatus(id, 'closed', null)
    const { own, row } = setup(id)
    await repos.ibDayLogRepo.insert(row('2026-12-07'))
    expect(await backfillDayPlans(own, () => {})).toBe(2)
    expect((await repos.ibDayPlanRepo.full(id, '2026-12-07')).map((p) => p.part)).toEqual(['limit', 'close'])
  })

  test('two starts at once write one set of parts', async () => {
    const { runId, own, row } = setup()
    await repos.ibDayLogRepo.insert(row('2026-12-07'))
    const written = await Promise.all([backfillDayPlans(own, () => {}), backfillDayPlans(own, () => {})])
    expect(written.sort()).toEqual([0, 2])
    expect(await repos.ibDayPlanRepo.full(runId, '2026-12-07')).toHaveLength(2)
  })
})
