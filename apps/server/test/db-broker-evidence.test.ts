import { test, expect, beforeAll, afterAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { getBrokerEvidenceRepos } from '../src/db/repos-broker-evidence'
import { brokerEvidenceOf } from '../src/domain/pending-evidence'
import type { BrokerOrderType, NewBrokerOrder } from '../src/domain/broker/repo-types'

const DAY = '2026-12-18'
const SETTINGS = { fields: {}, secretKeys: [] }

describeIf('db broker evidence lookup', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  let accountId = 0
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    accountId = await repos.brokerAccountRepo.insert({ nickname: `evidence-${Date.now()}`, platform: 'meritz', accountLast4: '7801', secretsEnc: 'v1:sealed', settings: SETTINGS })
  })
  afterAll(async () => { await repos.brokerAccountRepo.retire(accountId) })

  let seq = 0
  const fill = async (over: Partial<NewBrokerOrder> = {}, filledAt = '2026-12-18T21:00:00Z') => {
    const no = `ev${Date.now()}${seq++}`
    const id = await repos.brokerOrderRepo.insert({
      accountId, runId: null, kind: 'order', parentId: null, strategy: null, tradeDate: DAY, planRef: null, origin: 'owner', ticker: 'SOXL', orderExchange: '0066',
      side: 'buy', type: 'loc', price: 200_000n, shares: 3, status: 'filled', filledShares: 3, brokerOrderNo: no, brokerOrderDate: DAY, originalOrderNo: null,
      startsOn: null, endsOn: null, placedAt: Date.parse('2026-12-18T14:40:05Z'), route: 'none', refusalCode: null, refusalText: null, fee: null, feeShares: null, ...over,
    })
    const [row] = await repos.brokerFillRepo.putMany(id, [{ execNo: '1', shares: 3, price: 199_800n, fee: 3, filledAt: Date.parse(filledAt) }])
    return row!.id
  }

  test('the lookup gives brokerEvidenceOf of the order, in New York, keyed by fill id', async () => {
    const id = await fill()
    const out = await repos.brokerEvidenceRepo.forFills([id])
    expect(out.get(id)).toEqual(brokerEvidenceOf({ brokerFillId: id, side: 'buy', filledOn: DAY, type: 'loc', price: 200_000n, shares: 3, orderTime: '09:40:05' }))
  })

  test("the evidence of a fill is dated by its order's trade date", async () => {
    // 20:30 New York on Friday 12-18, an order of the session of 12-21
    const id = await fill({ tradeDate: '2026-12-21', brokerOrderDate: '2026-12-21' }, '2026-12-19T01:30:00Z')
    expect((await repos.brokerEvidenceRepo.forFills([id])).get(id)!.filledOn).toBe('2026-12-21')
  })

  test('a late execution whose UTC date is the next day keeps the day of its order', async () => {
    const id = await fill({}, '2026-12-19T01:10:00Z')
    expect((await repos.brokerEvidenceRepo.forFills([id])).get(id)!.filledOn).toBe(DAY)
  })

  test('one query answers many ids, and a sell keeps its side', async () => {
    const a = await fill()
    const b = await fill({ side: 'sell', type: 'limit', price: 600_000n, placedAt: null })
    const out = await repos.brokerEvidenceRepo.forFills([a, b])
    expect(out.size).toBe(2)
    expect(out.get(b)).toMatchObject({ side: 'sell', orderType: '매도/보통(지정가)', orderPrice: 600_000n, orderTime: null })
  })

  test('a missing id, an empty list and a type other give no entry', async () => {
    const other = await fill({ type: 'other' as BrokerOrderType, price: null })
    const real = await fill()
    const out = await repos.brokerEvidenceRepo.forFills([other, real, 2_000_000_000])
    expect([...out.keys()]).toEqual([real])
    let queries = 0
    const spy = new Proxy(db, { get(target, prop, receiver) { if (prop === 'select' || prop === 'execute') queries++; return Reflect.get(target, prop, receiver) } })
    expect((await getBrokerEvidenceRepos(spy).brokerEvidenceRepo.forFills([])).size).toBe(0)
    expect(queries).toBe(0)
    await getBrokerEvidenceRepos(spy).brokerEvidenceRepo.forFills([real])
    expect(queries).toBe(1)
  })

  test("a market order's evidence has order price 0", async () => {
    const id = await fill({ type: 'market', price: null })
    expect((await repos.brokerEvidenceRepo.forFills([id])).get(id)).toMatchObject({ orderPrice: 0n, orderType: '매수/시장가', orderPriceRead: true })
  })
})
