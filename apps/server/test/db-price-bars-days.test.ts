import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { candle, startOf } from './price-bar-fixture'
import { freshBarTicker } from './price-bar-ticker'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price bar repository: the candles of given days', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const used: string[] = []
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    used.length = 0
  })

  async function seed() {
    const ticker = freshBarTicker('BD', used)
    const other = freshBarTicker('BD', used)
    const day1 = [candle('2026-12-14', 2, { session: 'regular', high: 230_000n, close: 220_000n }), candle('2026-12-14', 0, { session: 'pre', high: 205_000n, close: 201_000n })]
    const day2 = [candle('2026-12-15', 0, { high: 250_000n, close: 240_000n })]
    await repos.priceBarRepo.store(ticker, '30m', [...day1, ...day2], '2026-12-15', '')
    await repos.priceBarRepo.store(ticker, '1h', [candle('2026-12-14', 1, { high: 999_000n, close: 998_000n })], '2026-12-15', '')
    await repos.priceBarRepo.store(other, '30m', [candle('2026-12-14', 3, { high: 777_000n, close: 776_000n })], '2026-12-15', '')
    return { ticker, other }
  }

  test("one day: only that day's 30-minute candles, ascending start, with session, high and close as stored", async () => {
    const { ticker } = await seed()
    expect(await repos.priceBarRepo.barsOn(ticker, ['2026-12-14'])).toEqual([
      { startAt: startOf('2026-12-14', 0), tradeDate: '2026-12-14', session: 'pre', high: 205_000n, close: 201_000n },
      { startAt: startOf('2026-12-14', 2), tradeDate: '2026-12-14', session: 'regular', high: 230_000n, close: 220_000n },
    ])
  })

  test('two days: both, ascending start whatever the order of the dates; the ticker is normalised', async () => {
    const { ticker } = await seed()
    const bars = await repos.priceBarRepo.barsOn(ticker.toLowerCase(), ['2026-12-15', '2026-12-14'])
    expect(bars.map((b) => [b.tradeDate, b.startAt])).toEqual([
      ['2026-12-14', startOf('2026-12-14', 0)], ['2026-12-14', startOf('2026-12-14', 2)], ['2026-12-15', startOf('2026-12-15', 0)],
    ])
    expect(typeof bars[0]!.startAt).toBe('number')
  })

  test('a day with no candle answers an empty list, and so does no day at all', async () => {
    const { ticker } = await seed()
    expect(await repos.priceBarRepo.barsOn(ticker, ['2026-12-16'])).toEqual([])
    expect(await repos.priceBarRepo.barsOn(ticker, [])).toEqual([])
  })

  test("another ticker's candles of the same day are not returned", async () => {
    const { other } = await seed()
    expect(await repos.priceBarRepo.barsOn(other, ['2026-12-14', '2026-12-15'])).toEqual([
      { startAt: startOf('2026-12-14', 3), tradeDate: '2026-12-14', session: 'regular', high: 777_000n, close: 776_000n },
    ])
  })
})
