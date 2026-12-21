import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { eq } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { vrFills } from '../src/db/schema'
import { getRepos } from '../src/db/repos'
import { confirmCheckedVr } from '../src/domain/vr/confirm-checked'
import { vrViewGroups } from '../src/domain/vr/pending-view'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'

const TODAY = '2026-11-10'
const DAY = '2026-11-09'

describeIf('db integration: the VR press books a broker row', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  test('the VR press books a broker row through writeDay with source broker and broker_fill_id', async () => {
    // db-broker-fill-source.test.ts keeps a VR row with broker fill id 9101 in the same scratch database, and the id is unique per table.
    const brokerFillId = 9_200_000 + (Date.now() % 100_000)
    const ticker = 'V' + `${Date.now()}`.slice(-10)
    const runId = await repos.vrRunRepo.create({ ticker, name: 'vrb-' + Date.now(), costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
    const run = (await repos.vrRunRepo.get(runId))!
    const fake = fakeBrokerEvidenceRepo([{
      brokerFillId, side: 'buy', filledOn: DAY, orderType: '매수/LOC', orderPrice: 451_600n, orderPriceRead: true, orderedShares: 3, orderTime: '09:31:05',
    }])
    const deps = { repos: { ...repos, brokerEvidenceRepo: fake }, today: TODAY }
    const [rowId] = await repos.vrPendingRepo.insertMany([{
      runId, captureId: null, brokerFillId, side: 'buy', shares: 3, price: 451_500n, fee: 7, filledOn: DAY, dateRead: true, dupPrice: null,
      orderPrice: 451_600n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05',
    }])
    const [g] = await vrViewGroups(run, deps)
    const res = await confirmCheckedVr(run, {
      groups: [{ day: DAY, side: 'buy', version: g!.version, settle: null, take: [{ key: `L${rowId}` }], delete: [], keep: [] }], accept: null,
    }, deps)
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1, refused: [] })
    const rows = await db.select({ source: vrFills.source, brokerFillId: vrFills.brokerFillId }).from(vrFills).where(eq(vrFills.runId, runId))
    expect(rows.map((r) => [r.source, r.brokerFillId])).toEqual([['broker', brokerFillId]])
    expect((await repos.vrPendingRepo.listForRun(runId, 'confirmed')).map((r) => r.id)).toEqual([rowId!])
    expect(await repos.vrFillRepo.listForRun(runId)).toMatchObject([{ source: 'broker', brokerFillId, orderType: '매수/LOC', orderPrice: 451_600n, orderedShares: 3, orderTime: '09:31:05' }])
  })
})
