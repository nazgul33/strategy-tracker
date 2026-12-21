import { beforeAll, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { applyMigrations, getDb } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { deleteIbFill } from '../src/domain/ib/booking'
import { confirmCheckedIb } from '../src/domain/ib/confirm-checked'
import { beginWrite } from '../src/domain/ib/entry'
import { ibViewGroups } from '../src/domain/ib/pending-view'
import type { IbPendingDeps } from '../src/domain/ib/pending-list'
import { IbCycleEndsError } from '../src/domain/ib/write-errors'
import { brokerEvidenceOf } from '../src/domain/pending-evidence'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'
import { nyNow } from './ny-now-fixture'

describeIf('db integration: IB broker rows', () => {
  let repos: ReturnType<typeof getRepos>
  let db: Awaited<ReturnType<typeof getDb>>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const newRun = (startDate: string) => {
    const u = `${Date.now()}${seq++}`
    return repos.ibRunRepo.create({
      ticker: 'W' + u.slice(-10), name: 'ib-broker-' + u, costPpm: 0, startDate,
      splits: 20, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
  /** A broker id no other test run reuses: the key is unique across every run. */
  const brokerId = () => 900_000_000 + Math.floor(Math.random() * 90_000_000)
  const storedOf = async (id: number) => {
    const [rows] = await db.execute(sql`select source, broker_fill_id as brokerFillId from ib_fills where id = ${id}`) as unknown as [{ source: string; brokerFillId: number | null }[], unknown]
    return [rows[0]!.source, rows[0]!.brokerFillId]
  }

  test('the IB press books a broker row through writeDay with source broker and broker_fill_id', async () => {
    const runId = await newRun('2026-12-01')
    const day = '2026-12-03'
    const id = brokerId()
    const [rowId] = await repos.ibPendingRepo.insertMany([{
      runId, captureId: null, brokerFillId: id, side: 'buy', shares: 3, price: 451_500n, fee: 7, filledOn: day, dateRead: true, dupPrice: null, orderPrice: 451_600n,
    }])
    const lookup = fakeBrokerEvidenceRepo([brokerEvidenceOf({ brokerFillId: id, side: 'buy', filledOn: day, type: 'loc', price: 451_600n, shares: 3, orderTime: null })])
    const deps: IbPendingDeps = { repos: { ...repos, brokerEvidenceRepo: lookup }, now: nyNow('2026-12-04', '10:00') }
    const run = (await repos.ibRunRepo.get(runId))!
    const group = (await ibViewGroups(run, deps, (await beginWrite(run, deps)).parts)).find((g) => g.key === day)!
    expect(group.lines.map((l) => l.left?.source)).toEqual(['broker'])
    const res = await confirmCheckedIb(run, {
      groups: [{ day, side: null, version: group.version, settle: null, take: [{ key: `L${rowId}` }], delete: [], keep: [] }], accept: null,
    }, deps)
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })
    const fills = await repos.ibFillRepo.listForRun(runId)
    expect(fills).toHaveLength(1)
    expect(await storedOf(fills[0]!.id)).toEqual(['broker', id])
    expect(fills[0]).toMatchObject({ source: 'broker', brokerFillId: id, orderPrice: 451_600n, shares: 3, fee: 7 })
    expect((await repos.ibPendingRepo.get(runId, rowId!))!.status).toBe('confirmed')
  })

  test('a rebook-later move keeps a broker fill\'s broker_fill_id and source', async () => {
    const [d1, d3, d4] = ['2026-12-01', '2026-12-03', '2026-12-04']
    const runId = await newRun(d1!)
    const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string, over: object = {}) =>
      ({ runId, side, shares, price, fee: 0, filledOn, source: 'manual' as const, orderKind: side === 'buy' ? 'main' : 'quarter', orderPrice: null, ...over })
    await repos.ibFillRepo.insert(fill('buy', 4, 100_000n, d1!))
    const extra = await repos.ibFillRepo.insert(fill('buy', 1, 100_000n, d1!))
    await repos.ibFillRepo.insert(fill('sell', 4, 120_000n, d3!))
    const id = brokerId()
    const later = await repos.ibFillRepo.insert(fill('buy', 2, 100_000n, d4!, { source: 'broker', brokerFillId: id }))
    expect(await storedOf(later)).toEqual(['broker', id])
    const run = (await repos.ibRunRepo.get(runId))!
    const deps = { repos, now: nyNow('2026-12-11', '11:00') }
    const asked = await deleteIbFill(run, extra, deps, { rebookLater: true }).catch((e: unknown) => e)
    expect(asked).toBeInstanceOf(IbCycleEndsError)
    await deleteIbFill(run, extra, deps, { rebookLater: true, acceptCycleEnd: (asked as IbCycleEndsError).token })
    const fills = await repos.ibFillRepo.listForRun(runId)
    const moved = fills.find((f) => f.filledOn === d4)!
    expect(moved.id).not.toBe(later)
    expect(await repos.ibFillRepo.get(runId, later)).toBeNull()
    expect(await storedOf(moved.id)).toEqual(['broker', id])
    expect(fills.filter((f) => f.brokerFillId === id)).toHaveLength(1)
    expect((await repos.ibCycleRepo.listForRun(runId)).map((c) => c.seq)).toEqual([1, 2])
  })
})
