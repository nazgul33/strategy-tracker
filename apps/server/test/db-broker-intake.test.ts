import { test, expect, describe, beforeAll, afterAll } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { eq } from 'drizzle-orm'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import { takeIn, type IntakeDeps } from '../src/domain/broker/intake'
import { pendingEvidence } from '../src/domain/pending-evidence'
import type { NewBrokerOrder } from '../src/domain/broker/repo-types'
import { groupFills, ibRowsOf, mrRowsOf, vrRowsOf } from '../src/domain/broker/pending-rows'
import { mrFills } from './broker-domain-fakes'

const DAY = '2026-12-18'

describeIf('db integration: the broker intake', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  let accountId = 0
  let deps: IntakeDeps
  const logs: string[] = []
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    accountId = await repos.brokerAccountRepo.insert({
      nickname: `intake-${Date.now()}`, platform: 'meritz', accountLast4: '7801', secretsEnc: 'v1:sealed', settings: { fields: {}, secretKeys: [] },
    })
    deps = { repos, log: (l) => logs.push(l) }
  })
  afterAll(async () => { await repos.brokerAccountRepo.retire(accountId) })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const link = (runId: number) => db.insert(s.runBrokers).values({ runId, accountId })
  const mrRun = async () => {
    const u = uniq()
    const ticker = 'T' + u.slice(-10)
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: 'intake-mr-' + u, poolCents: 1_000_000, costPpm: 10 })
    await link(runId)
    return { runId, ticker }
  }
  const vrRun = async () => {
    const u = uniq()
    const ticker = 'V' + u.slice(-10)
    const runId = await repos.vrRunRepo.create({ ticker, name: 'intake-vr-' + u, costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-12-01', ...DEFAULT_VR_SETTINGS })
    await link(runId)
    return { runId, ticker }
  }
  const ibRun = async () => {
    const u = uniq()
    const ticker = 'I' + u.slice(-10)
    const runId = await repos.ibRunRepo.create({
      ticker, name: 'intake-ib-' + u, costPpm: 0, startDate: '2026-12-01', splits: 20, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false,
      takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
    await link(runId)
    return { runId, ticker }
  }
  const finalOrder = async (runId: number, over: Partial<NewBrokerOrder>) => {
    const id = await repos.brokerOrderRepo.insert({
      accountId, runId, kind: 'order', parentId: null, strategy: null, tradeDate: DAY, planRef: null, origin: 'owner', orderExchange: '0537', side: 'sell',
      type: 'limit', price: 600_000n, shares: 10, status: 'filled', filledShares: 10, brokerOrderNo: uniq(), brokerOrderDate: DAY, originalOrderNo: null,
      startsOn: null, endsOn: null, placedAt: Date.parse('2026-12-18T14:40:05Z'), route: 'run', refusalCode: null, refusalText: null, fee: 512n, feeShares: 10,
      ticker: 'X', ...over,
    })
    await repos.brokerOrderRepo.update(id, { final: true })
    return id
  }

  test('takeIn writes MR, VR and IB rows that the pending views read as broker rows', async () => {
    const mr = await mrRun()
    const mrId = await finalOrder(mr.runId, { ticker: mr.ticker })
    await repos.brokerFillRepo.putMany(mrId, mrFills().map((f) => ({ ...f, filledAt: Date.parse('2026-12-18T21:00:00Z') })))
    expect(await takeIn(deps, (await repos.brokerOrderRepo.get(mrId))!, mr.runId)).toBe(2)
    const mrRows = (await repos.pendingRepo.listPending()).filter((r) => r.runId === mr.runId)
    expect(mrRows.map((r) => [r.shares, r.price, r.fee, r.filledOn, r.captureId, r.bucketIdx, r.status])).toEqual([
      [6, 600_000n, 5, DAY, null, null, 'pending'], [4, 600_500n, 0, DAY, null, null, 'pending'],
    ])
    expect((await repos.brokerOrderRepo.get(mrId))!.takenAt).not.toBeNull()

    const vr = await vrRun()
    const vrId = await finalOrder(vr.runId, { ticker: vr.ticker, side: 'buy', type: 'loc', price: 200_000n, shares: 3, filledShares: 3, fee: 300n, feeShares: 3 })
    await repos.brokerFillRepo.putMany(vrId, [{ execNo: '1', shares: 3, price: 199_800n, fee: 3, filledAt: Date.parse('2026-12-18T21:00:00Z') }])
    expect(await takeIn(deps, (await repos.brokerOrderRepo.get(vrId))!, vr.runId)).toBe(1)
    const vrRows = await repos.vrPendingRepo.listForRun(vr.runId, 'pending')
    expect(vrRows).toMatchObject([{ shares: 3, price: 199_800n, fee: 3, orderType: '매수/LOC', orderPrice: 200_000n, orderedShares: 3, orderTime: '09:40:05', dateRead: true, dupPrice: null, captureId: null }])
    const evidence = await pendingEvidence('vr', vrRows, repos)
    expect(evidence.get(vrRows[0]!.id)).toEqual({
      brokerFillId: vrRows[0]!.brokerFillId!, side: 'buy', filledOn: DAY, orderType: '매수/LOC', orderPrice: 200_000n, orderPriceRead: true, orderedShares: 3, orderTime: '09:40:05',
    })

    const ib = await ibRun()
    const ibId = await finalOrder(ib.runId, { ticker: ib.ticker, side: 'buy', type: 'moc', price: null, shares: 5, filledShares: 5, fee: null, feeShares: null })
    await repos.brokerFillRepo.putMany(ibId, [{ execNo: '1', shares: 5, price: 700_000n, fee: null, filledAt: Date.parse('2026-12-18T21:00:00Z') }])
    expect(await takeIn(deps, (await repos.brokerOrderRepo.get(ibId))!, ib.runId)).toBe(1)
    const ibRows = await repos.ibPendingRepo.listForRun(ib.runId, 'pending')
    expect(ibRows).toMatchObject([{ shares: 5, price: 700_000n, fee: null, orderPrice: null, dateRead: true, dupPrice: null, captureId: null }])
    expect((await pendingEvidence('ib', ibRows, repos)).get(ibRows[0]!.id)).toMatchObject({ orderType: '매수/MOC(시장가)', orderPrice: 0n, orderedShares: 5 })
  })

  test('a racing second takeIn writes nothing', async () => {
    const mr = await mrRun()
    const id = await finalOrder(mr.runId, { ticker: mr.ticker })
    await repos.brokerFillRepo.putMany(id, mrFills().map((f) => ({ ...f, filledAt: Date.parse('2026-12-18T21:00:00Z') })))
    const order = (await repos.brokerOrderRepo.get(id))!
    const written = await Promise.all([takeIn(deps, order, mr.runId), takeIn(deps, order, mr.runId)])
    expect(written.sort()).toEqual([0, 2])
    expect((await repos.pendingRepo.listPending()).filter((r) => r.runId === mr.runId)).toHaveLength(2)
  })

  describe('a retry after a crash between the rows and markTaken', () => {
    type Kind = 'mr' | 'vr' | 'ib'
    const kinds: Kind[] = ['mr', 'vr', 'ib']
    const runOf = { mr: mrRun, vr: vrRun, ib: ibRun }
    const record = { decision: null, keepCaptureId: null }
    const NO_REPLY = { fee: null as number | null }

    const scenario = async (kind: Kind) => {
      const run = await runOf[kind]()
      const id = await finalOrder(run.runId, { ticker: run.ticker })
      const fills = await repos.brokerFillRepo.putMany(id, mrFills().map((f) => ({ ...f, filledAt: Date.parse('2026-12-18T21:00:00Z') })))
      const order = (await repos.brokerOrderRepo.get(id))!
      const groups = groupFills(order, fills)
      const preInsert = async (n: number) => {
        const g = groups.slice(0, n)
        if (kind === 'mr') await repos.pendingRepo.insertMany(mrRowsOf(run.runId, order, g), undefined)
        else if (kind === 'vr') await repos.vrPendingRepo.insertMany(vrRowsOf(run.runId, order, g))
        else await repos.ibPendingRepo.insertMany(ibRowsOf(run.runId, order, g))
      }
      const rows = async () => {
        const raw = kind === 'mr'
          ? await db.select().from(s.mrPendingFills).where(eq(s.mrPendingFills.runId, run.runId))
          : kind === 'vr' ? await repos.vrPendingRepo.listForRun(run.runId) : await repos.ibPendingRepo.listForRun(run.runId)
        return raw.map((r) => ({ id: r.id, brokerFillId: r.brokerFillId, shares: r.shares, price: r.price, fee: r.fee ?? NO_REPLY.fee, status: r.status }))
          .sort((a, b) => a.id - b.id)
      }
      const flip = async (rowId: number, how: 'confirmed' | 'rejected') => {
        if (kind === 'mr') await repos.pendingRepo.decide(rowId, how)
        else if (kind === 'vr') {
          if (how === 'rejected') await repos.vrPendingRepo.reject(run.runId, rowId, record)
          else await db.update(s.vrPendingFills).set({ status: 'confirmed' }).where(eq(s.vrPendingFills.id, rowId))
        } else if (how === 'rejected') await repos.ibPendingRepo.reject(run.runId, rowId, { record })
        else await db.update(s.ibPendingFills).set({ status: 'confirmed' }).where(eq(s.ibPendingFills.id, rowId))
      }
      const take = async () => takeIn(deps, (await repos.brokerOrderRepo.get(id))!, run.runId)
      const taken = async () => (await repos.brokerOrderRepo.get(id))!.takenAt !== null
      return { id, groups, preInsert, rows, flip, take, taken }
    }

    for (const kind of kinds) {
      test(`${kind}: every row already written is counted as written, the order is taken and the rows stay`, async () => {
        const sc = await scenario(kind)
        await sc.preInsert(2)
        const before = await sc.rows()
        expect(before).toHaveLength(2)
        expect(await sc.take()).toBe(0)
        expect(await sc.taken()).toBe(true)
        expect(await sc.rows()).toEqual(before)
      })

      test(`${kind}: only the group that is missing is written when the first is already there`, async () => {
        const sc = await scenario(kind)
        await sc.preInsert(1)
        const [first] = await sc.rows()
        expect(await sc.take()).toBe(1)
        expect(await sc.taken()).toBe(true)
        const after = await sc.rows()
        expect(after).toHaveLength(2)
        expect(after[0]).toEqual(first!)
        expect(after.map((r) => [r.shares, r.price, r.fee, r.status])).toEqual([[6, 600_000n, 5, 'pending'], [4, 600_500n, 0, 'pending']])
      })

      for (const how of ['confirmed', 'rejected'] as const) {
        test(`${kind}: a row that was ${how} before the retry is not written again`, async () => {
          const sc = await scenario(kind)
          await sc.preInsert(2)
          const [first] = await sc.rows()
          await sc.flip(first!.id, how)
          const before = await sc.rows()
          expect(before.map((r) => r.status)).toEqual([how, 'pending'])
          expect(await sc.take()).toBe(0)
          expect(await sc.taken()).toBe(true)
          expect(await sc.rows()).toEqual(before)
        })
      }
    }

    test('an order whose stored executions fall short of its filled shares is not taken', async () => {
      const mr = await mrRun()
      const id = await finalOrder(mr.runId, { ticker: mr.ticker })
      await repos.brokerFillRepo.putMany(id, mrFills().slice(0, 2).map((f) => ({ ...f, filledAt: Date.parse('2026-12-18T21:00:00Z') })))
      const short: string[] = []
      expect(await takeIn({ ...deps, log: (l) => short.push(l) }, (await repos.brokerOrderRepo.get(id))!, mr.runId)).toBe(0)
      expect((await repos.brokerOrderRepo.get(id))!.takenAt).toBeNull()
      expect(short).toHaveLength(1)
      expect((await repos.pendingRepo.listPending()).filter((r) => r.runId === mr.runId)).toEqual([])
    })
  })
})
