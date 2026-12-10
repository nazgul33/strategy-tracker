import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { eq, inArray, sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { candle } from './price-bar-fixture'
import { freshBarTicker } from './price-bar-ticker'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price bar release stamp on the real repos', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const used: string[] = []
  const freshTicker = () => freshBarTicker('PR', used)
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    await db.delete(s.priceBarTickers).where(inArray(s.priceBarTickers.ticker, used))
    used.length = 0
  })

  const repo = () => repos.priceBarRepo
  const releasedAt = async (ticker: string) => (await repo().status(ticker))[0]!.releasedAt

  test('release stamps released_at; hold and restart clear it', async () => {
    const ticker = freshTicker()
    await repo().tickers.hold(ticker)
    expect(await releasedAt(ticker)).toBeNull()
    await repo().tickers.release(ticker)
    expect(Math.abs((await releasedAt(ticker))! - Date.now())).toBeLessThan(5_000)
    await repo().tickers.hold(ticker)
    expect(await releasedAt(ticker)).toBeNull()
    await repo().tickers.release(ticker)
    expect(await releasedAt(ticker)).not.toBeNull()
    await repo().tickers.hold(ticker)
    await repo().store(ticker, '30m', [candle('2026-12-03', 0)], '2026-12-04', '')
    expect(await repo().restart(ticker, '2026-12-05')).toBe('restarted')
    expect(await releasedAt(ticker)).toBeNull()
  })

  test('a restart clears a stamp left by an earlier release', async () => {
    const ticker = freshTicker()
    await repo().tickers.hold(ticker)
    await db.update(s.priceBarTickers).set({ releasedAt: '2026-12-01 10:00:00' }).where(eq(s.priceBarTickers.ticker, ticker))
    expect(await releasedAt(ticker)).not.toBeNull()
    expect(await repo().restart(ticker, '2026-12-05')).toBe('restarted')
    expect(await releasedAt(ticker)).toBeNull()
  })

  test('clearReleased clears only the value read: a stamp changed in between is kept', async () => {
    const ticker = freshTicker()
    await repo().tickers.hold(ticker)
    await repo().tickers.release(ticker)
    const r1 = (await releasedAt(ticker))!
    await db.update(s.priceBarTickers).set({ releasedAt: sql`from_unixtime(${r1 / 1000 + 2})` }).where(eq(s.priceBarTickers.ticker, ticker))
    const r2 = (await releasedAt(ticker))!
    expect(r2).toBe(r1 + 2_000)
    await repo().tickers.clearReleased(ticker, r1)
    expect(await releasedAt(ticker)).toBe(r2)
    await repo().tickers.clearReleased(ticker.toLowerCase(), r2)
    expect(await releasedAt(ticker)).toBeNull()
  })
})
