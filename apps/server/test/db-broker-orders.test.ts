import { test, expect, beforeAll, afterAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import { isDuplicateKey } from '../src/db/duplicate-key'
import { NICKNAME_UNIQUE, type NewBrokerAccount, type NewBrokerOrder } from '../src/domain/broker/repo-types'
import { insertBrokerFill } from './broker-fill-rows'

const SETTINGS = { fields: { macAddress: 'AA-BB-CC-DD-EE-FF' }, secretKeys: ['appKey'] }
const DAY = '2026-12-18'

describeIf('db broker orders, fills and run links', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  const made: number[] = []
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })
  // The test database is shared by every DB suite: a live account left here would show up in the account lists of the others.
  afterAll(async () => { for (const id of made) await repos.brokerAccountRepo.retire(id) })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const account = async (nickname = `acct-${uniq()}`, over: Partial<NewBrokerAccount> = {}) => {
    const id = await repos.brokerAccountRepo.insert({ nickname, platform: 'meritz', accountLast4: '7801', secretsEnc: 'v1:sealed', settings: SETTINGS, ...over })
    made.push(id)
    return id
  }
  const order = (accountId: number, over: Partial<NewBrokerOrder> = {}): NewBrokerOrder => ({
    accountId, runId: null, kind: 'order', parentId: null, strategy: null, tradeDate: DAY, planRef: null, origin: 'owner', ticker: 'SOXL',
    orderExchange: '0066', side: 'buy', type: 'loc', price: 200_000n, shares: 3, status: 'open', filledShares: 0, brokerOrderNo: '1741315',
    brokerOrderDate: DAY, originalOrderNo: null, startsOn: null, endsOn: null, placedAt: null, route: 'none', refusalCode: null, refusalText: null,
    fee: null, feeShares: null, ...over,
  })
  const mrRun = () => {
    const u = uniq()
    return repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'T' + u.slice(-10), name: 'bo-mr-' + u, poolCents: 1_000_000, costPpm: 10 })
  }
  const link = (runId: number, accountId: number) => db.insert(s.runBrokers).values({ runId, accountId })

  test('an order is unique per account, kind, order date and number', async () => {
    const a = await account()
    await repos.brokerOrderRepo.insert(order(a))
    let caught: unknown = null
    try { await repos.brokerOrderRepo.insert(order(a)) } catch (e) { caught = e }
    expect(isDuplicateKey(caught, 'broker_orders_number_unique')).toBe(true)
    await expect(repos.brokerOrderRepo.insert(order(a, { kind: 'reservation' }))).resolves.toBeGreaterThan(0)
    await expect(repos.brokerOrderRepo.insert(order(a, { brokerOrderDate: '2026-12-19' }))).resolves.toBeGreaterThan(0)
    expect((await repos.brokerOrderRepo.byNumber(a, 'order', DAY, '1741315'))!.kind).toBe('order')
    expect((await repos.brokerOrderRepo.byNumber(a, 'reservation', DAY, '1741315'))!.kind).toBe('reservation')
    expect(await repos.brokerOrderRepo.byNumber(a, 'order', DAY, 'nope')).toBeNull()
  })

  test('a limit order without a price is refused by the database', async () => {
    const a = await account()
    await expect(repos.brokerOrderRepo.insert(order(a, { type: 'limit', price: null }))).rejects.toThrow()
    await expect(repos.brokerOrderRepo.insert(order(a, { type: 'loc', price: null }))).rejects.toThrow()
    await expect(repos.brokerOrderRepo.insert(order(a, { type: 'loo', price: null }))).rejects.toThrow()
    await expect(repos.brokerOrderRepo.insert(order(a, { type: 'moc', price: null }))).resolves.toBeGreaterThan(0)
  })

  test('an order row round-trips with its instants, price and fee', async () => {
    const a = await account()
    const id = await repos.brokerOrderRepo.insert(order(a, { placedAt: Date.parse('2026-12-18T14:40:05Z'), fee: 300n, feeShares: 3, startsOn: DAY, endsOn: '2026-12-31' }))
    const row = (await repos.brokerOrderRepo.get(id))!
    expect(row).toMatchObject({ id, accountId: a, kind: 'order', type: 'loc', price: 200_000n, placedAt: Date.parse('2026-12-18T14:40:05Z'), fee: 300n, feeShares: 3, startsOn: DAY, endsOn: '2026-12-31', takenAt: null, finalAt: null, askedAt: null })
    expect(Math.abs(row.createdAt - Date.now())).toBeLessThan(5000)
    await repos.brokerOrderRepo.update(id, { status: 'filled', filledShares: 3, final: true })
    const done = (await repos.brokerOrderRepo.get(id))!
    expect(done).toMatchObject({ status: 'filled', filledShares: 3 })
    const first = done.finalAt
    expect(first).not.toBeNull()
    await db.execute(sql`update broker_orders set final_at = from_unixtime(1700000000) where id = ${id}`)
    await repos.brokerOrderRepo.update(id, { final: true })
    expect((await repos.brokerOrderRepo.get(id))!.finalAt).toBe(1_700_000_000_000)
  })

  test('notFinal, finalUntaken, forRun, asksFor and liveReservations select by their rules', async () => {
    const a = await account()
    const run = await mrRun()
    const open = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '1', runId: run, route: 'run' }))
    const done = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '2', runId: run, route: 'run', status: 'filled', filledShares: 3 }))
    await repos.brokerOrderRepo.update(done, { final: true })
    const old = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '3', runId: run, route: 'run', tradeDate: '2026-12-10' }))
    const oldDone = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '4', runId: run, route: 'run', tradeDate: '2026-12-10' }))
    await repos.brokerOrderRepo.update(oldDone, { final: true })
    const ask = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '5', ticker: 'TQQQ' }))
    await repos.brokerOrderRepo.setRoute(ask, 'asked', null)
    const res = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '6', kind: 'reservation', startsOn: '2026-12-01', endsOn: '2026-12-31' }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '7', kind: 'reservation', startsOn: '2026-12-01', endsOn: '2026-12-10' }))

    expect((await repos.brokerOrderRepo.notFinal(a)).map((r) => r.id)).toEqual([open, old, ask, res, res + 1])
    expect((await repos.brokerOrderRepo.finalUntaken(a)).map((r) => r.id)).toEqual([done, oldDone])
    expect((await repos.brokerOrderRepo.forRun(run, DAY)).map((r) => r.id)).toEqual([open, done, old])
    expect((await repos.brokerOrderRepo.asksFor(a, 'TQQQ')).map((r) => r.id)).toEqual([ask])
    expect(await repos.brokerOrderRepo.asksFor(a, 'SOXL')).toEqual([])
    expect((await repos.brokerOrderRepo.get(ask))!.askedAt).not.toBeNull()
    expect((await repos.brokerOrderRepo.liveReservations(a, DAY)).map((r) => r.id)).toEqual([res])
  })

  test('unroutedFor lists the rows of the ticker that no run owns yet, of the day or later, or not final', async () => {
    const a = await account()
    const run = await mrRun()
    const wait = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '1', route: 'wait' }))
    const none = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '2', route: 'none', status: 'filled', filledShares: 3 }))
    await repos.brokerOrderRepo.update(none, { final: true })
    const oldOpen = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '3', route: 'none', tradeDate: '2026-12-10' }))
    const oldDone = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '4', route: 'none', tradeDate: '2026-12-10' }))
    await repos.brokerOrderRepo.update(oldDone, { final: true })
    const res = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '5', kind: 'reservation', route: 'wait', startsOn: '2026-12-01', endsOn: '2026-12-31' }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '6', route: 'personal' }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '7', route: 'asked' }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '8', route: 'run', runId: run }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '9', ticker: 'TQQQ', route: 'wait' }))
    expect((await repos.brokerOrderRepo.unroutedFor(a, 'SOXL', DAY)).map((r) => r.id)).toEqual([wait, none, oldOpen, res])
  })

  /** Final orders dated the day before `DAY`, `DAY` and the next trading day, then an open one dated the day before. */
  const aroundDay = async (accountId: number, over: Partial<NewBrokerOrder>) => {
    const ids: number[] = []
    for (const [i, date] of ['2026-12-17', DAY, '2026-12-21', '2026-12-17'].entries()) {
      ids.push(await repos.brokerOrderRepo.insert(order(accountId, { ...over, brokerOrderNo: String(i + 1), tradeDate: date, brokerOrderDate: date })))
    }
    for (const id of ids.slice(0, 3)) await repos.brokerOrderRepo.update(id, { final: true })
    return ids
  }

  test('forRun lists a final order dated after the day asked, and still leaves out a final order dated before it', async () => {
    const run = await mrRun()
    const [, asked, next, open] = await aroundDay(await account(), { runId: run, route: 'run' })
    expect((await repos.brokerOrderRepo.forRun(run, DAY)).map((r) => r.id)).toEqual([asked!, next!, open!])
  })

  test('unroutedFor lists a final order dated after the day asked, and still leaves out a final order dated before it', async () => {
    const a = await account()
    const [, asked, next, open] = await aroundDay(a, { route: 'none' })
    expect((await repos.brokerOrderRepo.unroutedFor(a, 'SOXL', DAY)).map((r) => r.id)).toEqual([asked!, next!, open!])
  })

  test('byNumberOnDates finds the orders of one number on the given order dates only', async () => {
    const a = await account()
    const other = await account()
    const d17 = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '9', brokerOrderDate: '2026-12-17' }))
    const d19 = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '9', brokerOrderDate: '2026-12-19' }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '9', brokerOrderDate: '2026-12-20' }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '8', brokerOrderDate: '2026-12-19' }))
    await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: '9', brokerOrderDate: '2026-12-19', kind: 'reservation' }))
    await repos.brokerOrderRepo.insert(order(other, { brokerOrderNo: '9', brokerOrderDate: '2026-12-19' }))
    expect((await repos.brokerOrderRepo.byNumberOnDates(a, '9', ['2026-12-17', '2026-12-19'])).map((r) => r.id)).toEqual([d17, d19])
    expect(await repos.brokerOrderRepo.byNumberOnDates(a, '9', [])).toEqual([])
  })

  test('putMany inserts each execution once and answers every row in exec order', async () => {
    const a = await account()
    const id = await repos.brokerOrderRepo.insert(order(a))
    const row = (execNo: string, shares: number) => ({ execNo, shares, price: 199_800n, fee: execNo === '1' ? 3 : null, filledAt: Date.parse('2026-12-18T21:00:00Z') })
    const first = await repos.brokerFillRepo.putMany(id, [row('1', 1), row('2', 1)])
    expect(first.map((r) => r.execNo)).toEqual(['1', '2'])
    const second = await repos.brokerFillRepo.putMany(id, [row('2', 5), row('3', 1)])
    expect(second.map((r) => r.execNo)).toEqual(['1', '2', '3'])
    expect(second.map((r) => r.shares)).toEqual([1, 1, 1])
    expect(second[0]).toMatchObject({ brokerOrderId: id, price: 199_800n, fee: 3, filledAt: Date.parse('2026-12-18T21:00:00Z') })
    expect(second[1]!.fee).toBeNull()
    expect(await repos.brokerFillRepo.putMany(id, [])).toHaveLength(3)
    expect(await repos.brokerFillRepo.forOrder(id)).toEqual(second)
    const ten = await repos.brokerFillRepo.putMany(id, [row('10', 1)])
    expect(ten.map((r) => r.execNo)).toEqual(['1', '2', '3', '10'])
  })

  test('markTaken and answer are guarded', async () => {
    const a = await account()
    const run = await mrRun()
    const id = await repos.brokerOrderRepo.insert(order(a))
    expect(await repos.brokerOrderRepo.markTaken(id)).toBe(true)
    expect(await repos.brokerOrderRepo.markTaken(id)).toBe(false)
    expect((await repos.brokerOrderRepo.get(id))!.takenAt).not.toBeNull()

    const ask = await repos.brokerOrderRepo.insert(order(a, { brokerOrderNo: 'ask' }))
    expect(await repos.brokerOrderRepo.answer(ask, { route: 'personal' })).toBe(false)
    await repos.brokerOrderRepo.setRoute(ask, 'asked', null)
    expect(await repos.brokerOrderRepo.answer(ask, { route: 'run', runId: run })).toBe(true)
    expect(await repos.brokerOrderRepo.answer(ask, { route: 'personal' })).toBe(false)
    expect(await repos.brokerOrderRepo.get(ask)).toMatchObject({ route: 'run', runId: run })
    expect((await repos.brokerOrderRepo.get(ask))!.answeredAt).not.toBeNull()
  })

  test('runsOnAccount, liveAccountIds and accountRuns', async () => {
    const a = await account()
    const open = await mrRun()
    const closed = await mrRun()
    const mpop = await mrRun()
    await link(open, a)
    await link(closed, a)
    await repos.runRepo.updateStatus(closed, 'closed')
    const runs = await repos.runBrokerRepo.runsOnAccount(a)
    expect(runs.map((r) => [r.runId, r.status, r.level])).toEqual([[open, 'active', 'manual'], [closed, 'closed', 'manual']])
    expect(runs[0]).toMatchObject({ strategyKey: 'mean-reversion' })
    expect(Math.abs(runs[0]!.createdAt - Date.now())).toBeLessThan(5000)
    expect(await repos.runBrokerRepo.get(open)).toMatchObject({ runId: open, accountId: a, level: 'manual' })
    expect(await repos.runBrokerRepo.get(mpop)).toBeNull()
    expect(await repos.runBrokerRepo.liveAccountIds()).toContain(a)
    const all = await repos.runBrokerRepo.accountRuns()
    expect(all.get(open)).toBe('meritz')
    expect(all.get(closed)).toBe('meritz')
    expect(all.has(mpop)).toBe(false)
    await repos.runRepo.updateStatus(open, 'closed')
    expect(await repos.runBrokerRepo.liveAccountIds()).not.toContain(a)
  })

  test('accountHasRecords sees a run link or an order', async () => {
    const withRun = await account()
    const withOrder = await account()
    const bare = await account()
    await link(await mrRun(), withRun)
    await repos.brokerOrderRepo.insert(order(withOrder))
    expect(await repos.runBrokerRepo.accountHasRecords(withRun)).toBe(true)
    expect(await repos.runBrokerRepo.accountHasRecords(withOrder)).toBe(true)
    expect(await repos.runBrokerRepo.accountHasRecords(bare)).toBe(false)
  })

  test('a pending row with a broker_fill_id that is not a broker_fills row is refused', async () => {
    const mr = await mrRun()
    const ticker = (await repos.runRepo.get(mr))!.ticker
    const u = uniq()
    const vr = await repos.vrRunRepo.create({
      ticker: 'V' + u.slice(-10), name: 'bo-vr-' + u, costPpm: 25, g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000,
      cycleDepositCents: 12_300, initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02',
    })
    const ib = await repos.ibRunRepo.create({
      ticker: 'B' + u.slice(-10), name: 'bo-ib-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
    const missing = 2_000_000_000
    await expect(repos.pendingRepo.insert({ runId: mr, ticker, captureId: null, bucketIdx: null, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', status: 'pending', brokerFillId: missing })).rejects.toThrow()
    await expect(repos.vrPendingRepo.insertMany([{ runId: vr, captureId: null, brokerFillId: missing, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null }])).rejects.toThrow()
    await expect(repos.ibPendingRepo.insertMany([{ runId: ib, captureId: null, brokerFillId: missing, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null }])).rejects.toThrow()
    const real = await insertBrokerFill(db)
    await expect(repos.pendingRepo.insert({ runId: mr, ticker, captureId: null, bucketIdx: null, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', status: 'pending', brokerFillId: real })).resolves.toBeGreaterThan(0)
  })

  test('account rows no longer carry token_enc', async () => {
    const a = await account()
    await repos.brokerAccountRepo.putToken(a, 'v1:tok', 1_798_000_000_000)
    const row = (await repos.brokerAccountRepo.list()).find((r) => r.id === a)!
    expect('tokenEnc' in row).toBe(false)
    expect('liveNickname' in row).toBe(false)
    expect('tokenEnc' in (await repos.brokerAccountRepo.get(a))!).toBe(false)
    expect(await repos.brokerAccountRepo.getToken(a)).toEqual({ tokenEnc: 'v1:tok', expiresAt: 1_798_000_000_000 })
  })

  test('retire wipes the secrets, the settings fields, the token and the check, once', async () => {
    const a = await account()
    await repos.brokerAccountRepo.putToken(a, 'v1:tok', 1_798_000_000_000)
    await repos.brokerAccountRepo.putCheck(a, { ok: true })
    expect(await repos.brokerAccountRepo.retire(a)).toBe(true)
    const [raw] = await db.select().from(s.brokerAccounts).where(sql`id = ${a}`)
    expect(raw).toMatchObject({ secretsEnc: '', settingsJson: '{"fields":{},"secretKeys":[]}', tokenEnc: null, tokenExpiresAt: null, lastCheckJson: null, lastCheckAt: null, liveNickname: null })
    expect(raw!.retiredAt).not.toBeNull()
    expect(await repos.brokerAccountRepo.getToken(a)).toBeNull()
    expect((await repos.brokerAccountRepo.list()).map((r) => r.id)).not.toContain(a)
    expect(await repos.brokerAccountRepo.get(a)).toBeNull()
    expect(await repos.brokerAccountRepo.labelOf(a)).toEqual({ nickname: raw!.nickname, platform: 'meritz', accountLast4: '7801', retired: true })
    expect(await repos.brokerAccountRepo.retire(a)).toBe(false)
    expect(await repos.brokerAccountRepo.retire(a + 100_000)).toBe(false)
    expect(await repos.brokerAccountRepo.labelOf(a + 100_000)).toBeNull()
  })

  test("a retired account's nickname can be used again", async () => {
    const nick = `Main US ${uniq()}`
    const first = await account(nick)
    await repos.brokerAccountRepo.retire(first)
    const second = await account(nick)
    expect(second).toBeGreaterThan(first)
    let caught: unknown = null
    try { await repos.brokerAccountRepo.insert({ nickname: nick, platform: 'meritz', accountLast4: '7801', secretsEnc: 'v1:sealed', settings: SETTINGS }) } catch (e) { caught = e }
    expect(isDuplicateKey(caught, NICKNAME_UNIQUE)).toBe(true)
    expect((await repos.brokerAccountRepo.labelOf(second))).toMatchObject({ nickname: nick, retired: false })
  })

  test("a retired account is not a live account id", async () => {
    const a = await account()
    await link(await mrRun(), a)
    expect(await repos.runBrokerRepo.liveAccountIds()).toContain(a)
    await repos.brokerAccountRepo.retire(a)
    expect(await repos.runBrokerRepo.liveAccountIds()).not.toContain(a)
  })
})
