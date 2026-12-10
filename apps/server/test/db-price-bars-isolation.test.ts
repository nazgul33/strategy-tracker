import { describe, test, expect, beforeAll, afterAll, afterEach } from 'bun:test'
import { inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/mysql2'
import mysql from 'mysql2/promise'
import { getDb, applyMigrations } from '../src/db/client'
import { getPriceBarRepos } from '../src/db/repos-price-bars'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { candle, startOf } from './price-bar-fixture'
import { freshBarTicker } from './price-bar-ticker'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const never = (ms: number) => new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))

describeIf('store keeps its split guard on a connection whose session level is READ COMMITTED', () => {
  let db: Db
  let readCommitted: Db
  let pool: mysql.Pool
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    pool = mysql.createPool({ uri: process.env.TEST_DATABASE_URL!, dateStrings: true, connectionLimit: 1 })
    pool.on('connection', (c) => { c.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED') })
    readCommitted = drizzle(pool, { schema: s, mode: 'default' })
  })
  afterAll(async () => { await pool?.end() })

  const used: string[] = []
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    await db.delete(s.priceSplits).where(inArray(s.priceSplits.ticker, used))
    used.length = 0
  })

  // the store's insert into price_bars is running (the blocker's uncommitted row holds its key), so its locking read is done
  const insertRunning = async (ticker: string) => {
    const [rows] = await db.execute(sql`select count(*) as n from information_schema.processlist where info like ${`insert into \`price_bars\`%'${ticker}'%`}`)
    return Number((rows as unknown as { n: string }[])[0]!.n) > 0
  }

  test('a split insert waits for the store, which holds the gap lock of a ticker with no split row', async () => {
    const ticker = freshBarTicker('PI', used)
    expect((await readCommitted.execute(sql`select @@transaction_isolation as level`))[0]).toMatchObject([{ level: 'READ-COMMITTED' }])

    // the store is held after its locking read by an uncommitted row with the key of the candle it writes
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let inserted!: () => void
    const blockerReady = new Promise<void>((r) => { inserted = r })
    const blocker = db.transaction(async (tx) => {
      await tx.insert(s.priceBars).values({
        ticker, barSize: '30m', startAt: startOf('2026-12-15', 0), tradeDate: '2026-12-15', session: 'regular',
        open: 1n, high: 1n, low: 1n, close: 1n, volume: 1n,
      })
      inserted()
      await gate
    })
    await blockerReady

    const storing = getPriceBarRepos(readCommitted).priceBarRepo.store(ticker, '30m', [candle('2026-12-15', 0)], '2026-12-15', '')
    let splitting: Promise<void> | undefined
    try {
      for (let i = 0; i < 100 && !(await insertRunning(ticker)); i++) await Bun.sleep(20)
      expect(await insertRunning(ticker)).toBe(true)

      splitting = (async () => { await db.insert(s.priceSplits).values({ ticker, effectiveOn: '2026-12-16', numerator: 2, denominator: 1, source: 'provider' }) })()
      expect(await Promise.race([splitting, never(300)])).toBe('pending')
      release()
      await blocker
      expect(await storing).toBe('stored')
      await splitting
    } finally {
      release()
      await Promise.allSettled([blocker, storing, splitting])
    }
  })
})
