import { test, expect, beforeAll } from 'bun:test'
import { emptyState } from '@st/core'
import { sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { manualMrFill } from '../src/domain/mr/booking'
import { confirmCheckedMr, type MrPressDeps } from '../src/domain/mr/confirm-checked'
import { mrRunGroups } from '../src/domain/mr/pending-view'
import { brokerEvidenceOf } from '../src/domain/pending-evidence'
import type { InTransaction } from '../src/domain/repo-types'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'
import { silentNotifier } from './booking-fakes'
import { insertBrokerFill } from './broker-fill-rows'

const TODAY = '2026-11-15'
const DAY = '2026-11-10'

describeIf('db integration: MR broker rows', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
  })

  test('the MR press books a broker row through the real repositories with source broker and broker_fill_id', async () => {
    const brokerFillId = await insertBrokerFill(db, { shares: 10, price: 1_530_000n })
    const fake = fakeBrokerEvidenceRepo([brokerEvidenceOf({ brokerFillId, side: 'sell', filledOn: DAY, type: 'loc', price: 1_530_000n, shares: 10, orderTime: '09:31:05' })])
    const repos = { ...getRepos(db), brokerEvidenceRepo: fake }
    // The transaction's repositories carry the lookup too.
    const inTransaction: InTransaction = (fn) => db.transaction((tx) => fn({ ...getRepos(tx), brokerEvidenceRepo: fake }))
    const deps: MrPressDeps = { repos, today: TODAY, notify: silentNotifier, inTransaction, defaultCostPpm: 700 }
    const u = `${Date.now()}`
    const runId = await repos.runRepo.create({
      strategyKey: 'mean-reversion', ticker: 'B' + u.slice(-10), name: 'mrbroker-' + u, poolCents: 10_000_000, costPpm: 0,
      initialRunState: { buckets: emptyState(10).buckets, cashCents: 10_000_000, closed: [], ages: {} },
    })
    await manualMrFill(runId, { side: 'buy', shares: 10, price: '100.00', fee: '0.00', filledOn: DAY, bucketIdx: 0 }, deps)
    const rowId = await repos.pendingRepo.insert({
      runId, ticker: (await repos.runRepo.get(runId))!.ticker, captureId: null, brokerFillId, bucketIdx: null, side: 'sell', shares: 10, price: 1_530_000n, fee: 123, filledOn: DAY, status: 'pending',
    })

    const groups = await mrRunGroups((await repos.runRepo.get(runId))!, { ...deps, defaultCostPpm: 700 } as Parameters<typeof mrRunGroups>[1])
    const group = groups.find((g) => g.key === `${DAY}:sell`)!
    expect(group.lines[0]!.left).toMatchObject({ key: `L${rowId}`, source: 'broker', shot: null, captureId: null, hasImage: false })

    const res = await confirmCheckedMr(runId, {
      groups: [{ day: DAY, side: 'sell', version: group.version, settle: null, take: [{ key: `L${rowId}`, bucketIdx: 0 }], delete: [], keep: [] }], accept: null,
    }, deps)
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })

    const fill = (await repos.fillRepo.listForRun(runId)).find((f) => f.side === 'sell')!
    expect(fill).toMatchObject({ source: 'broker', brokerFillId, orderType: 'target', orderPrice: 1_530_000n, orderedShares: 10, orderTime: '09:31:05' })
    const [rows] = (await db.execute(sql`SELECT source, broker_fill_id FROM mr_fills WHERE id = ${fill.id}`)) as unknown as [{ source: string; broker_fill_id: number }[], unknown]
    expect(rows.map((r) => [r.source, r.broker_fill_id])).toEqual([['broker', brokerFillId]])
    expect((await repos.pendingRepo.get(rowId))!.status).toBe('confirmed')
  })
})
