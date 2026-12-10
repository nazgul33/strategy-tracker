import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { eq, inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import type { CollectOutcome } from '../src/market/price-bars'
import { candle, startOf } from './price-bar-fixture'
import { freshBarTicker } from './price-bar-ticker'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price bar outcomes on the real repos', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const used: string[] = []
  const freshTicker = () => freshBarTicker('PO', used)
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    await db.delete(s.priceBarTickers).where(inArray(s.priceBarTickers.ticker, used))
    used.length = 0
  })

  const repo = () => repos.priceBarRepo
  const rowOf = async (ticker: string) => (await repo().status(ticker))[0]
  const record = async (ticker: string, ...outcomes: CollectOutcome[]) => {
    for (const o of outcomes) await repo().tickers.recordOutcome(ticker, o)
  }

  test('failed and no-data grow the streak; stored and every held outcome reset it', async () => {
    const ticker = freshTicker()
    await repo().tickers.ensure(ticker, 'run')
    await record(ticker, 'failed', 'no-data', 'failed')
    expect((await rowOf(ticker))!.failStreak).toBe(3)
    await record(ticker, 'stored')
    expect((await rowOf(ticker))!.failStreak).toBe(0)
    await record(ticker, 'failed', 'gap')
    expect((await rowOf(ticker))!.failStreak).toBe(0)
    for (const held of ['terms-changed', 'split-pending', 'splits-changed'] as const) {
      await record(ticker, 'failed', 'failed')
      expect((await rowOf(ticker))!.failStreak).toBe(2)
      await record(ticker, held)
      expect(await rowOf(ticker)).toMatchObject({ failStreak: 0, lastOutcome: held })
    }
  })

  test('the outcome, its time and the streak are read back by status', async () => {
    const ticker = freshTicker()
    await repo().tickers.ensure(ticker, 'owner')
    expect(await rowOf(ticker)).toMatchObject({ lastOutcome: undefined, lastOutcomeAt: null, failStreak: 0, releasedAt: null })
    await record(ticker, 'failed')
    const row = (await rowOf(ticker))!
    expect(row.lastOutcome).toBe('failed')
    expect(Math.abs(row.lastOutcomeAt! - Date.now())).toBeLessThan(5_000)
    expect(row.failStreak).toBe(1)
  })

  test('an unknown stored text reads as undefined', async () => {
    const ticker = freshTicker()
    await repo().tickers.ensure(ticker, 'run')
    await db.update(s.priceBarTickers).set({ lastOutcome: 'surprise' }).where(eq(s.priceBarTickers.ticker, ticker))
    expect((await rowOf(ticker))!.lastOutcome).toBeUndefined()
    await record(ticker, 'gap')
    expect((await rowOf(ticker))!.lastOutcome).toBe('gap')
  })

  test('recordOutcome for a ticker with no row makes no row and does not throw', async () => {
    const ticker = freshTicker()
    await repo().tickers.recordOutcome(ticker, 'failed')
    expect(await db.select().from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, ticker))).toEqual([])
    expect(await repo().status(ticker)).toEqual([])
  })

  test('status(ticker) answers that ticker only, counts included; an unknown ticker answers []', async () => {
    const [a, b] = [freshTicker(), freshTicker()]
    for (const t of [a, b]) await repo().tickers.ensure(t, 'run')
    await repo().store(a, '30m', [candle('2026-12-03', 0), candle('2026-12-03', 1)], '2026-12-04', '')
    await repo().store(b, '30m', [candle('2026-12-03', 0)], '2026-12-04', '')
    const only = await repo().status(a.toLowerCase())
    expect(only.map((r) => r.ticker)).toEqual([a])
    expect(only[0]).toMatchObject({ count30m: 2, newest30m: startOf('2026-12-03', 1) })
    expect((await repo().status(b))[0]).toMatchObject({ count30m: 1 })
    expect(await repo().status(freshTicker())).toEqual([])
    expect((await repo().status()).filter((r) => used.includes(r.ticker)).map((r) => r.ticker)).toEqual([a, b].sort())
  })

  test('withSource answers the tickers of one source, ascending', async () => {
    const [a, b, c] = [freshTicker(), freshTicker(), freshTicker()]
    await repo().tickers.ensure(b, 'owner')
    await repo().tickers.ensure(c, 'owner')
    await repo().tickers.ensure(a, 'run')
    const owners = (await repo().tickers.withSource('owner')).filter((t) => used.includes(t))
    expect(owners).toEqual([b, c].sort())
    expect((await repo().tickers.withSource('run')).filter((t) => used.includes(t))).toEqual([a])
    expect((await repo().tickers.withSource('sim')).filter((t) => used.includes(t))).toEqual([])
    const all = await repo().tickers.withSource('owner')
    expect(all).toEqual([...all].sort())
  })
})
