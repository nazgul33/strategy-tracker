import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewFill, NewPending } from '../src/domain/repo-types'
import type { NewVrFill } from '../src/domain/vr/repo-types'
import type { NewIbFill } from '../src/domain/ib/repo-types'
import { insertBrokerFill } from './broker-fill-rows'

describeIf('db integration: a row or fill with no broker fill id reads back with no brokerFillId key', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const bid = () => insertBrokerFill(db)
  const hasKey = (rows: readonly object[]) => rows.map((r) => 'brokerFillId' in r)

  test('MR fills: listForRun', async () => {
    const u = uniq()
    const ticker = 'K' + u.slice(-10)
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: 'key-mr-' + u, poolCents: 1_000_000, costPpm: 10 })
    const f = (over: Partial<NewFill>): NewFill =>
      ({ runId, ticker, bucketIdx: 0, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'manual', ...over })
    const id = await bid()
    await repos.fillRepo.insert(f({ source: 'manual' }))
    await repos.fillRepo.insert(f({ source: 'capture' }))
    await repos.fillRepo.insert(f({ source: 'broker', brokerFillId: id }))
    const rows = await repos.fillRepo.listForRun(runId)
    expect(hasKey(rows)).toEqual([false, false, true])
    expect(rows[2]!.brokerFillId).toBe(id)
  })

  test('MR pending rows: get and listPending', async () => {
    const u = uniq()
    const ticker = 'K' + u.slice(-10)
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: 'key-mrp-' + u, poolCents: 1_000_000, costPpm: 10 })
    const cap = (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + u, status: 'parsed' })).id!
    const p = (over: Partial<NewPending>): NewPending =>
      ({ runId, ticker, captureId: null, bucketIdx: null, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', status: 'pending', ...over })
    const id = await bid()
    const shot = await repos.pendingRepo.insert(p({ captureId: cap }))
    const plain = await repos.pendingRepo.insert(p({}))
    const broker = await repos.pendingRepo.insert(p({ brokerFillId: id }))
    expect(hasKey([(await repos.pendingRepo.get(shot))!, (await repos.pendingRepo.get(plain))!, (await repos.pendingRepo.get(broker))!])).toEqual([false, false, true])
    expect((await repos.pendingRepo.get(broker))!.brokerFillId).toBe(id)
    const mine = (await repos.pendingRepo.listPending()).filter((r) => r.runId === runId).sort((a, b) => a.id - b.id)
    expect(mine.map((r) => r.id)).toEqual([shot, plain, broker])
    expect(hasKey(mine)).toEqual([false, false, true])
  })

  test('VR fills: listForRun and get', async () => {
    const u = uniq()
    const runId = await repos.vrRunRepo.create({
      ticker: 'V' + u.slice(-10), name: 'key-vr-' + u, costPpm: 25, g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000,
      cycleDepositCents: 12_300, initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02',
    })
    const f = (over: Partial<NewVrFill>): NewVrFill => ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'manual', ...over })
    const id = await bid()
    const typed = await repos.vrFillRepo.insert(f({ source: 'manual' }))
    const shot = await repos.vrFillRepo.insert(f({ source: 'capture' }))
    const broker = await repos.vrFillRepo.insert(f({ source: 'broker', brokerFillId: id }))
    expect(hasKey(await repos.vrFillRepo.listForRun(runId))).toEqual([false, false, true])
    expect(hasKey([(await repos.vrFillRepo.get(runId, typed))!, (await repos.vrFillRepo.get(runId, shot))!, (await repos.vrFillRepo.get(runId, broker))!])).toEqual([false, false, true])
    expect((await repos.vrFillRepo.get(runId, broker))!.brokerFillId).toBe(id)
  })

  test('IB fills: listForRun and get', async () => {
    const u = uniq()
    const runId = await repos.ibRunRepo.create({
      ticker: 'B' + u.slice(-10), name: 'key-ib-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
    const f = (over: Partial<NewIbFill>): NewIbFill =>
      ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null, ...over })
    const id = await bid()
    const typed = await repos.ibFillRepo.insert(f({ source: 'manual' }))
    const shot = await repos.ibFillRepo.insert(f({ source: 'capture' }))
    const broker = await repos.ibFillRepo.insert(f({ source: 'broker', brokerFillId: id }))
    expect(hasKey(await repos.ibFillRepo.listForRun(runId))).toEqual([false, false, true])
    expect(hasKey([(await repos.ibFillRepo.get(runId, typed))!, (await repos.ibFillRepo.get(runId, shot))!, (await repos.ibFillRepo.get(runId, broker))!])).toEqual([false, false, true])
    expect((await repos.ibFillRepo.get(runId, broker))!.brokerFillId).toBe(id)
  })
})
