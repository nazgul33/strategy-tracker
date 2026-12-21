import { test, expect, beforeAll } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewPending, NewFill } from '../src/domain/repo-types'
import type { NewVrFill, NewVrPending } from '../src/domain/vr/repo-types'
import type { NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { insertBrokerFill } from './broker-fill-rows'

describeIf('db integration: broker fill ids on pending rows and fills', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  async function selectRows<T>(q: SQL): Promise<T[]> {
    const [rows] = (await db.execute(q)) as unknown as [T[], unknown]
    return rows
  }

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  // A broker fill id is unique per table, and a real `broker_fills` row each time.
  const bid = () => insertBrokerFill(db)

  const newMr = async () => {
    const u = uniq()
    const id = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'M' + u.slice(-10), name: 'bf-mr-' + u, poolCents: 1_000_000, costPpm: 10 })
    return { id, ticker: 'M' + u.slice(-10) }
  }
  const newVr = () => {
    const u = uniq()
    return repos.vrRunRepo.create({
      ticker: 'V' + u.slice(-10), name: 'bf-vr-' + u, costPpm: 25, g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000,
      cycleDepositCents: 12_300, initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02',
    })
  }
  const newIb = () => {
    const u = uniq()
    return repos.ibRunRepo.create({
      ticker: 'B' + u.slice(-10), name: 'bf-ib-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
  const newCapture = async (runId: number) => (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + uniq(), status: 'parsed' })).id!

  const mrPending = (runId: number, ticker: string, over: Partial<NewPending> = {}): NewPending =>
    ({ runId, ticker, captureId: null, bucketIdx: null, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', status: 'pending', ...over })
  const vrPending = (runId: number, over: Partial<NewVrPending> = {}): NewVrPending =>
    ({ runId, captureId: null, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
  const ibPending = (runId: number, over: Partial<NewIbPending> = {}): NewIbPending =>
    ({ runId, captureId: null, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
  const mrFill = (runId: number, ticker: string, over: Partial<NewFill> = {}): NewFill =>
    ({ runId, ticker, bucketIdx: 0, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'broker', ...over })
  const vrFill = (runId: number, over: Partial<NewVrFill> = {}): NewVrFill =>
    ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'broker', ...over })
  const ibFill = (runId: number, over: Partial<NewIbFill> = {}): NewIbFill =>
    ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'broker', orderKind: null, orderPrice: null, ...over })

  test('a VR and an IB pending row may hold a broker fill id and no capture', async () => {
    const vr = await newVr()
    const v = await bid()
    const [vid] = await repos.vrPendingRepo.insertMany([vrPending(vr, { brokerFillId: v })])
    expect(await repos.vrPendingRepo.get(vr, vid!)).toMatchObject({ captureId: null, brokerFillId: v })
    const ib = await newIb()
    const i = await bid()
    const [iid] = await repos.ibPendingRepo.insertMany([ibPending(ib, { brokerFillId: i })])
    expect(await repos.ibPendingRepo.get(ib, iid!)).toMatchObject({ captureId: null, brokerFillId: i })
  })

  test('a VR or IB pending row with both a capture and a broker fill id, or with neither, is refused', async () => {
    const vr = await newVr()
    const vc = await newCapture(vr)
    await expect(repos.vrPendingRepo.insertMany([vrPending(vr, { captureId: vc, brokerFillId: await bid() })])).rejects.toThrow()
    await expect(repos.vrPendingRepo.insertMany([vrPending(vr)])).rejects.toThrow()
    const ib = await newIb()
    const ic = await newCapture(ib)
    await expect(repos.ibPendingRepo.insertMany([ibPending(ib, { captureId: ic, brokerFillId: await bid() })])).rejects.toThrow()
    await expect(repos.ibPendingRepo.insertMany([ibPending(ib)])).rejects.toThrow()
  })

  test('an MR pending row may have neither, one or the other, but not both', async () => {
    const { id, ticker } = await newMr()
    const cap = await newCapture(id)
    await expect(repos.pendingRepo.insert(mrPending(id, ticker, { captureId: null }))).resolves.toBeGreaterThan(0)
    await expect(repos.pendingRepo.insert(mrPending(id, ticker, { captureId: cap }))).resolves.toBeGreaterThan(0)
    await expect(repos.pendingRepo.insert(mrPending(id, ticker, { captureId: null, brokerFillId: await bid() }))).resolves.toBeGreaterThan(0)
    await expect(repos.pendingRepo.insert(mrPending(id, ticker, { captureId: cap, brokerFillId: await bid() }))).rejects.toThrow()
  })

  test('a broker fill id is unique within each pending table and each fill table; many rows have none', async () => {
    const mr = await newMr()
    const mrCap = await newCapture(mr.id)
    const m = await bid()
    await repos.pendingRepo.insert(mrPending(mr.id, mr.ticker, { brokerFillId: m }))
    await expect(repos.pendingRepo.insert(mrPending(mr.id, mr.ticker, { brokerFillId: m }))).rejects.toThrow()
    await repos.pendingRepo.insert(mrPending(mr.id, mr.ticker, { captureId: mrCap }))
    await repos.pendingRepo.insert(mrPending(mr.id, mr.ticker, { captureId: mrCap }))

    const vr = await newVr()
    const vrCap = await newCapture(vr)
    const v = await bid()
    await repos.vrPendingRepo.insertMany([vrPending(vr, { brokerFillId: v })])
    await expect(repos.vrPendingRepo.insertMany([vrPending(vr, { brokerFillId: v })])).rejects.toThrow()
    await expect(repos.vrPendingRepo.insertMany([vrPending(vr, { captureId: vrCap }), vrPending(vr, { captureId: vrCap })])).resolves.toHaveLength(2)

    const ib = await newIb()
    const ibCap = await newCapture(ib)
    const i = await bid()
    await repos.ibPendingRepo.insertMany([ibPending(ib, { brokerFillId: i })])
    await expect(repos.ibPendingRepo.insertMany([ibPending(ib, { brokerFillId: i })])).rejects.toThrow()
    await expect(repos.ibPendingRepo.insertMany([ibPending(ib, { captureId: ibCap }), ibPending(ib, { captureId: ibCap })])).resolves.toHaveLength(2)

    const mf = await bid()
    await repos.fillRepo.insert(mrFill(mr.id, mr.ticker, { brokerFillId: mf }))
    await expect(repos.fillRepo.insert(mrFill(mr.id, mr.ticker, { brokerFillId: mf }))).rejects.toThrow()
    await repos.fillRepo.insert(mrFill(mr.id, mr.ticker, { source: 'manual' }))
    await repos.fillRepo.insert(mrFill(mr.id, mr.ticker, { source: 'manual' }))
    const vf = await bid()
    await repos.vrFillRepo.insert(vrFill(vr, { brokerFillId: vf }))
    await expect(repos.vrFillRepo.insert(vrFill(vr, { brokerFillId: vf }))).rejects.toThrow()
    await repos.vrFillRepo.insert(vrFill(vr, { source: 'manual' }))
    await repos.vrFillRepo.insert(vrFill(vr, { source: 'manual' }))
    const jf = await bid()
    await repos.ibFillRepo.insert(ibFill(ib, { brokerFillId: jf }))
    await expect(repos.ibFillRepo.insert(ibFill(ib, { brokerFillId: jf }))).rejects.toThrow()
    await repos.ibFillRepo.insert(ibFill(ib, { source: 'manual' }))
    await repos.ibFillRepo.insert(ibFill(ib, { source: 'manual' }))
  })

  test('the fill tables take source broker with a broker fill id', async () => {
    const mr = await newMr()
    const vr = await newVr()
    const ib = await newIb()
    const [m, v, i] = [await bid(), await bid(), await bid()]
    await repos.fillRepo.insert(mrFill(mr.id, mr.ticker, { brokerFillId: m }))
    await repos.vrFillRepo.insert(vrFill(vr, { brokerFillId: v }))
    await repos.ibFillRepo.insert(ibFill(ib, { brokerFillId: i }))
    for (const [table, runId, id] of [['mr_fills', mr.id, m], ['vr_fills', vr, v], ['ib_fills', ib, i]] as const) {
      const rows = await selectRows<{ source: string; broker_fill_id: number }>(sql`SELECT source, broker_fill_id FROM ${sql.raw(table)} WHERE run_id = ${runId}`)
      expect(rows.map((r) => [r.source, r.broker_fill_id])).toEqual([['broker', id]])
    }
  })

  test('a screenshot pending row reads back with no brokerFillId key; a broker row reads back with it', async () => {
    const vr = await newVr()
    const vrCap = await newCapture(vr)
    const vId = await bid()
    const [vShot, vBroker] = await repos.vrPendingRepo.insertMany([vrPending(vr, { captureId: vrCap }), vrPending(vr, { brokerFillId: vId })])
    const vShotRow = (await repos.vrPendingRepo.get(vr, vShot!))!
    expect('brokerFillId' in vShotRow).toBe(false)
    expect((await repos.vrPendingRepo.get(vr, vBroker!))!.brokerFillId).toBe(vId)
    expect((await repos.vrPendingRepo.listForRun(vr)).map((r) => 'brokerFillId' in r)).toEqual([false, true])

    const ib = await newIb()
    const ibCap = await newCapture(ib)
    const iId = await bid()
    const [iShot, iBroker] = await repos.ibPendingRepo.insertMany([ibPending(ib, { captureId: ibCap }), ibPending(ib, { brokerFillId: iId })])
    const iShotRow = (await repos.ibPendingRepo.get(ib, iShot!))!
    expect('brokerFillId' in iShotRow).toBe(false)
    expect((await repos.ibPendingRepo.get(ib, iBroker!))!.brokerFillId).toBe(iId)
    expect((await repos.ibPendingRepo.listForRun(ib)).map((r) => 'brokerFillId' in r)).toEqual([false, true])
  })
})
