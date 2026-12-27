import { test, expect, beforeAll, afterAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { AccountReadState } from '../src/domain/broker/repo-types'

const NONE: AccountReadState = { lastReadAt: null, lastTriedAt: null, failedAt: null, failures: 0, failure: null, toldAt: null, toldFailure: null }

describeIf('db broker account reads', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  const made: number[] = []
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })
  // The test database is shared by every DB suite: a live account left here would show up in the account lists of the others.
  afterAll(async () => { for (const id of made) await repos.brokerAccountRepo.remove(id) })

  const account = async () => {
    const id = await repos.brokerAccountRepo.insert({ nickname: `reads-${Date.now()}-${made.length}`, platform: 'meritz', accountLast4: '7801', secretsEnc: 'v1:sealed', settings: { fields: {}, secretKeys: [] } })
    made.push(id)
    return id
  }
  const count = async (id: number) => {
    const [rows] = await db.execute(sql`select count(*) as n from broker_account_reads where account_id = ${id}`)
    return Number((rows as unknown as { n: number }[])[0]!.n)
  }

  test('an account with no read has no row', async () => {
    expect(await repos.brokerReadRepo.get(await account())).toBeNull()
  })

  test('put keeps one row per account and the instants come back to the second', async () => {
    const id = await account()
    await repos.brokerReadRepo.put(id, { ...NONE, lastReadAt: Date.parse('2026-12-18T21:20:05.700Z'), lastTriedAt: Date.parse('2026-12-19T01:10:00.900Z') })
    expect(await repos.brokerReadRepo.get(id)).toEqual({ ...NONE, lastReadAt: Date.parse('2026-12-18T21:20:05Z'), lastTriedAt: Date.parse('2026-12-19T01:10:00Z') })
    const failed: AccountReadState = {
      lastReadAt: Date.parse('2026-12-18T21:20:05Z'), lastTriedAt: Date.parse('2026-12-22T01:10:00Z'), failedAt: Date.parse('2026-12-19T01:10:00Z'), failures: 3, failure: 'unreachable',
      toldAt: Date.parse('2026-12-19T01:10:01Z'), toldFailure: 'unreachable',
    }
    await repos.brokerReadRepo.put(id, failed)
    expect(await repos.brokerReadRepo.get(id)).toEqual(failed)
    expect(await count(id)).toBe(1)
    await repos.brokerReadRepo.put(id, NONE)
    expect(await repos.brokerReadRepo.get(id)).toEqual(NONE)
    expect(await count(id)).toBe(1)
  })

  test('removing the account removes its row', async () => {
    const id = await account()
    await repos.brokerReadRepo.put(id, NONE)
    expect(await count(id)).toBe(1)
    await repos.brokerAccountRepo.remove(id)
    expect(await count(id)).toBe(0)
  })
})
