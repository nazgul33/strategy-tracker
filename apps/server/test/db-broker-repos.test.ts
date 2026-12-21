import { test, expect, beforeAll, beforeEach } from 'bun:test'
import { eq, sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import { isDuplicateKey } from '../src/db/duplicate-key'
import { NICKNAME_UNIQUE, type BrokerAccountRepo, type BrokerSymbolRepo, type NewBrokerAccount } from '../src/domain/broker/repo-types'

const SETTINGS = { fields: { macAddress: 'AA-BB-CC-DD-EE-FF' }, secretKeys: ['appKey', 'appSecret'] }
const acct = (nickname: string, over: Partial<NewBrokerAccount> = {}): NewBrokerAccount =>
  ({ nickname, platform: 'meritz', accountLast4: '0042', secretsEnc: 'v1:sealed', settings: SETTINGS, ...over })

describeIf('db broker repos', () => {
  let accounts: BrokerAccountRepo
  let symbols: BrokerSymbolRepo
  let db: Awaited<ReturnType<typeof getDb>>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    const repos = getRepos(db)
    accounts = repos.brokerAccountRepo
    symbols = repos.brokerSymbolRepo
  })
  beforeEach(async () => {
    // An account that an order or a run points to stays (a retired account is left out of `list`).
    await db.execute(sql`delete from broker_accounts where id not in (select account_id from broker_orders) and id not in (select account_id from run_brokers)`)
    await db.delete(s.brokerSymbols)
  })

  test('insert, get and list round-trip', async () => {
    const a = await accounts.insert(acct('first'))
    const b = await accounts.insert(acct('second', { accountLast4: '9999', settings: { fields: {}, secretKeys: [] } }))
    const row = await accounts.get(a)
    expect(row).not.toBeNull()
    expect(row!.id).toBe(a)
    expect(row!.nickname).toBe('first')
    expect(row!.platform).toBe('meritz')
    expect(row!.accountLast4).toBe('0042')
    expect(row!.secretsEnc).toBe('v1:sealed')
    expect(row!.settings).toEqual(SETTINGS)
    expect(Math.abs(row!.createdAt - Date.now())).toBeLessThan(5000)
    expect(Math.abs(row!.updatedAt - Date.now())).toBeLessThan(5000)
    expect(row!.lastCheck).toBeNull()
    expect(row!.lastCheckAt).toBeNull()
    expect((await accounts.list()).map((r) => r.id)).toEqual([a, b])
    expect((await accounts.list())[1]!.settings).toEqual({ fields: {}, secretKeys: [] })
    expect(await accounts.get(b + 1000)).toBeNull()
  })

  test('a taken nickname is a duplicate key', async () => {
    await accounts.insert(acct('same'))
    let caught: unknown = null
    try { await accounts.insert(acct('same')) } catch (e) { caught = e }
    expect(caught).not.toBeNull()
    expect(isDuplicateKey(caught, NICKNAME_UNIQUE)).toBe(true)
  })

  test('the token round-trip', async () => {
    const id = await accounts.insert(acct('tok'))
    expect(await accounts.getToken(id)).toBeNull()
    await accounts.putToken(id, 'v1:x', 1_798_000_000_000)
    expect(await accounts.getToken(id)).toEqual({ tokenEnc: 'v1:x', expiresAt: 1_798_000_000_000 })
    await accounts.clearToken(id)
    expect(await accounts.getToken(id)).toBeNull()
  })

  test('update with clearToken and clearCheck nulls the four columns and moves updated_at', async () => {
    const id = await accounts.insert(acct('upd'))
    await accounts.putToken(id, 'v1:x', 1_798_000_000_000)
    await accounts.putCheck(id, { ok: true })
    await db.update(s.brokerAccounts).set({ updatedAt: '2020-01-01 00:00:00' })
    const before = (await accounts.get(id))!
    expect(before.updatedAt).toBeLessThan(Date.now() - 86_400_000)
    expect(before.lastCheckAt).not.toBeNull()

    expect(await accounts.update(id, { clearToken: true, clearCheck: true })).toBe(true)
    const after = (await accounts.get(id))!
    expect(await accounts.getToken(id)).toBeNull()
    expect(after.lastCheck).toBeNull()
    expect(after.lastCheckAt).toBeNull()
    expect(Math.abs(after.updatedAt - Date.now())).toBeLessThan(5000)
    const [raw] = await db.select().from(s.brokerAccounts).where(eq(s.brokerAccounts.id, id))
    expect(raw!.tokenEnc).toBeNull()
    expect(raw!.tokenExpiresAt).toBeNull()
    expect(raw!.lastCheckJson).toBeNull()
    expect(raw!.lastCheckAt).toBeNull()
    expect(after.nickname).toBe('upd')
  })

  test('update sets the given fields and leaves the others', async () => {
    const id = await accounts.insert(acct('fields'))
    await accounts.putToken(id, 'v1:x', 1_798_000_000_000)
    const settings = { fields: { macAddress: '11-22-33-44-55-66' }, secretKeys: ['appKey'] }
    expect(await accounts.update(id, { nickname: 'renamed', accountLast4: '1234', secretsEnc: 'v1:new', settings })).toBe(true)
    const row = (await accounts.get(id))!
    expect(row).toMatchObject({ nickname: 'renamed', accountLast4: '1234', secretsEnc: 'v1:new', settings, platform: 'meritz' })
    expect(await accounts.getToken(id)).toEqual({ tokenEnc: 'v1:x', expiresAt: 1_798_000_000_000 })
    expect(await accounts.update(id + 1000, { nickname: 'nobody' })).toBe(false)
    expect(await accounts.update(id, {})).toBe(true)
  })

  test('putCheck stores JSON and answers the stored instant', async () => {
    const id = await accounts.insert(acct('chk'))
    const at = await accounts.putCheck(id, { ok: true, usdOrderable: '1' })
    expect(at).not.toBeNull()
    const row = (await accounts.get(id))!
    expect(at).toBe(row.lastCheckAt)
    expect(row.lastCheck).toEqual({ ok: true, usdOrderable: '1' })
    expect(await accounts.putCheck(id + 1000, { ok: true })).toBeNull()
  })

  test('remove answers false the second time', async () => {
    const id = await accounts.insert(acct('gone'))
    expect(await accounts.remove(id)).toBe(true)
    expect(await accounts.remove(id)).toBe(false)
    expect(await accounts.get(id)).toBeNull()
  })

  test('symbols upsert', async () => {
    expect(await symbols.get('meritz', 'TQQQ')).toBeNull()
    await symbols.put('meritz', { ticker: 'TQQQ', orderExchange: 'NASD', priceExchange: 'NAS' })
    await symbols.put('meritz', { ticker: 'TQQQ', orderExchange: 'AMEX', priceExchange: 'AMS' })
    expect(await db.select().from(s.brokerSymbols)).toHaveLength(1)
    const got = (await symbols.get('meritz', 'TQQQ'))!
    expect(got.orderExchange).toBe('AMEX')
    expect(got.priceExchange).toBe('AMS')
    expect(Math.abs(got.resolvedAt - Date.now())).toBeLessThan(5000)
    expect(await symbols.get('other', 'TQQQ')).toBeNull()
  })
})
