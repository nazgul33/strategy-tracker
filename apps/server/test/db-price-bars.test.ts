import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import type { PriceBarStatusRow } from '../src/domain/repo-types'
import { candle, startOf } from './price-bar-fixture'
import { freshBarTicker } from './price-bar-ticker'
import { recordSplit } from './price-seed'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price bar repository on the real repos', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const used: string[] = []
  const freshTicker = () => freshBarTicker('PB', used)
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    await db.delete(s.priceBarTickers).where(inArray(s.priceBarTickers.ticker, used))
    await db.delete(s.priceSplits).where(inArray(s.priceSplits.ticker, used))
    used.length = 0
  })

  const rowsOf = (ticker: string) => db.select().from(s.priceBars).where(inArray(s.priceBars.ticker, [ticker])).orderBy(s.priceBars.barSize, s.priceBars.startAt)

  test('store writes the bars, with the ticker normalised, and answers stored', async () => {
    const ticker = freshTicker()
    const out = await repos.priceBarRepo.store(ticker.toLowerCase(), '30m', [candle('2026-12-15', 0), candle('2026-12-15', 1, { session: 'pre' })], '2026-12-15', '')
    expect(out).toBe('stored')
    expect(await rowsOf(ticker)).toMatchObject([
      { ticker, barSize: '30m', startAt: startOf('2026-12-15', 0), tradeDate: '2026-12-15', session: 'regular', open: 200_000n, high: 210_000n, low: 190_000n, close: 200_000n, volume: 1_000n },
      { startAt: startOf('2026-12-15', 1), session: 'pre' },
    ])
    expect((await rowsOf(ticker))[0]!.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })

  test('a bar of today is written again by every store', async () => {
    const ticker = freshTicker()
    await repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-15', 0)], '2026-12-15', '')
    await repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-15', 0, { open: 1n, high: 5n, low: 1n, close: 3n, volume: 7n, session: 'post' })], '2026-12-15', '')
    expect(await rowsOf(ticker)).toMatchObject([{ open: 1n, high: 5n, low: 1n, close: 3n, volume: 7n, session: 'post' }])
  })

  test('a bar of an earlier day is left as it was, and a missing one of that day is added', async () => {
    const ticker = freshTicker()
    await repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-14', 0)], '2026-12-14', '')
    const out = await repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-14', 0, { close: 9n }), candle('2026-12-14', 1, { close: 8n })], '2026-12-15', '')
    expect(out).toBe('stored')
    expect(await rowsOf(ticker)).toMatchObject([{ startAt: startOf('2026-12-14', 0), close: 200_000n }, { startAt: startOf('2026-12-14', 1), close: 8n }])
  })

  test('the two sizes are kept apart', async () => {
    const ticker = freshTicker()
    await repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-15', 0)], '2026-12-15', '')
    await repos.priceBarRepo.store(ticker, '1h', [candle('2026-12-15', 0, { close: 5n })], '2026-12-15', '')
    expect(await rowsOf(ticker)).toMatchObject([{ barSize: '30m', close: 200_000n }, { barSize: '1h', close: 5n }])
  })

  test('an empty list stores nothing and still answers by the guard', async () => {
    const ticker = freshTicker()
    expect(await repos.priceBarRepo.store(ticker, '30m', [], '2026-12-15', '')).toBe('stored')
    expect(await repos.priceBarRepo.store(ticker, '30m', [], '2026-12-15', '2026-12-10:2/1')).toBe('splits-changed')
    expect(await rowsOf(ticker)).toEqual([])
  })

  test('stores 12,000 bars in one call', async () => {
    const ticker = freshTicker()
    const bars = Array.from({ length: 12_000 }, (_, i) => candle('2026-11-02', i, { close: BigInt(10_000 + i) }))
    expect(await repos.priceBarRepo.store(ticker, '1h', bars, '2026-12-15', '')).toBe('stored')
    const rows = await rowsOf(ticker)
    expect(rows).toHaveLength(12_000)
    expect(rows[11_999]).toMatchObject({ startAt: startOf('2026-11-02', 11_999), close: 21_999n })
  })

  test('a store whose expected splits differ writes nothing', async () => {
    const ticker = freshTicker()
    await recordSplit(db, { ticker, effectiveOn: '2026-12-10', numerator: 2, denominator: 1 }, [])
    const bars = [candle('2026-12-15', 0), candle('2026-12-14', 0)]
    expect(await repos.priceBarRepo.store(ticker, '30m', bars, '2026-12-15', '')).toBe('splits-changed')
    expect(await rowsOf(ticker)).toEqual([])
    expect(await repos.priceBarRepo.store(ticker, '30m', bars, '2026-12-15', '2026-12-10:2/1')).toBe('stored')
    expect(await rowsOf(ticker)).toHaveLength(2)
  })

  test('providerSplitsKey lists the provider splits oldest first and leaves the owner splits out', async () => {
    const ticker = freshTicker()
    expect(await repos.priceBarRepo.providerSplitsKey(ticker)).toBe('')
    await recordSplit(db, { ticker, effectiveOn: '2026-12-10', numerator: 3, denominator: 2 }, [])
    await recordSplit(db, { ticker, effectiveOn: '2026-06-01', numerator: 1, denominator: 10 }, [])
    await repos.priceSplitRepo.recordOwner({ ticker, effectiveOn: '2026-09-01', numerator: 2, denominator: 1 })
    expect(await repos.priceBarRepo.providerSplitsKey(ticker.toLowerCase())).toBe('2026-06-01:1/10,2026-12-10:3/2')
  })

  test('closesOn, newestStart and status over two tickers and both sizes', async () => {
    const [a, b] = [freshTicker(), freshTicker()]
    const { priceBarRepo } = repos
    await priceBarRepo.tickers.ensure(a, 'run')
    await priceBarRepo.tickers.ensure(b, 'owner')
    await priceBarRepo.tickers.markBackfilled(a, '30m')
    await priceBarRepo.store(a, '30m', [candle('2026-12-14', 0, { close: 11n }), candle('2026-12-14', 1, { close: 12n }), candle('2026-12-15', 0, { close: 13n })], '2026-12-15', '')
    await priceBarRepo.store(a, '1h', [candle('2026-12-15', 0, { close: 21n })], '2026-12-15', '')
    await priceBarRepo.store(b, '1h', [candle('2026-12-10', 0), candle('2026-12-11', 0)], '2026-12-15', '')

    const closes = await priceBarRepo.closesOn(a.toLowerCase(), '30m', [startOf('2026-12-14', 1), startOf('2026-12-15', 0), 5])
    expect([...closes]).toEqual([[startOf('2026-12-14', 1), 12n], [startOf('2026-12-15', 0), 13n]])
    expect((await priceBarRepo.closesOn(a, '1h', [startOf('2026-12-15', 0)])).get(startOf('2026-12-15', 0))).toBe(21n)
    expect((await priceBarRepo.closesOn(a, '30m', [])).size).toBe(0)
    expect(await priceBarRepo.newestStart(a, '30m')).toBe(startOf('2026-12-15', 0))
    expect(await priceBarRepo.newestStart(b, '30m')).toBeNull()
    expect(await priceBarRepo.newestStart(b, '1h')).toBe(startOf('2026-12-11', 0))

    const status = (await priceBarRepo.status()).filter((r) => r.ticker === a || r.ticker === b)
    const expected: PriceBarStatusRow[] = [
      { ticker: a, source: 'run', count30m: 3, count1h: 1, oldest30m: startOf('2026-12-14', 0), newest30m: startOf('2026-12-15', 0), newestTradeDate30m: '2026-12-15', backfilled30m: true, backfilled30mAt: expect.any(Number), backfilled1h: false, simUsedOn: null, usedOn: null, removalToldOn: null, held: false, hold: null, askedAt: null, restartedOn: null, createdAt: expect.any(Number), lastOutcome: undefined, lastOutcomeAt: null, failStreak: 0, releasedAt: null },
      { ticker: b, source: 'owner', count30m: 0, count1h: 2, oldest30m: null, newest30m: null, newestTradeDate30m: null, backfilled30m: false, backfilled30mAt: null, backfilled1h: false, simUsedOn: null, usedOn: null, removalToldOn: null, held: false, hold: null, askedAt: null, restartedOn: null, createdAt: expect.any(Number), lastOutcome: undefined, lastOutcomeAt: null, failStreak: 0, releasedAt: null },
    ]
    expect(status).toEqual(expected.sort((x, y) => (x.ticker < y.ticker ? -1 : 1)))
  })

  test('tickers.ensure twice keeps a backfill mark and takes the given source', async () => {
    const ticker = freshTicker()
    const { tickers } = repos.priceBarRepo
    expect(await tickers.get(ticker)).toBeNull()
    await tickers.ensure(ticker, 'owner')
    expect(await tickers.get(ticker)).toEqual({ backfilled30m: false, backfilled1h: false, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: null })
    await tickers.markBackfilled(ticker.toLowerCase(), '1h')
    await tickers.ensure(ticker, 'run')
    expect(await tickers.get(ticker)).toEqual({ backfilled30m: false, backfilled1h: true, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: null })
    expect((await repos.priceBarRepo.status()).find((r) => r.ticker === ticker)).toMatchObject({ source: 'run', backfilled1h: true })
    await tickers.markBackfilled(ticker, '30m')
    expect(await tickers.get(ticker)).toEqual({ backfilled30m: true, backfilled1h: true, backfilled30mAt: expect.any(Number), held: false, heldThrough: null, askedAt: null, restartedOn: null })
  })

  test('markBackfilled answers true for a ticker that was ensured, also a second time, and false for one that was not', async () => {
    const ticker = freshTicker()
    const { tickers } = repos.priceBarRepo
    expect(await tickers.markBackfilled(ticker, '30m')).toBe(false)
    expect(await tickers.get(ticker)).toBeNull()
    await tickers.ensure(ticker, 'run')
    expect(await tickers.markBackfilled(ticker.toLowerCase(), '30m')).toBe(true)
    expect(await tickers.markBackfilled(ticker, '30m')).toBe(true)
    expect(await tickers.get(ticker)).toEqual({ backfilled30m: true, backfilled1h: false, backfilled30mAt: expect.any(Number), held: false, heldThrough: null, askedAt: null, restartedOn: null })
  })

  test('get answers the time of the 30-minute mark in epoch milliseconds, whatever the connection\'s zone; unmark clears one mark and keeps the other and the source', async () => {
    const ticker = freshTicker()
    const { tickers } = repos.priceBarRepo
    await tickers.ensure(ticker, 'owner')
    const before = Date.now()
    await tickers.markBackfilled(ticker, '30m')
    await tickers.markBackfilled(ticker, '1h')
    const marked = (await tickers.get(ticker))!.backfilled30mAt!
    // the column holds whole seconds, and the database's clock may differ a little from this one's
    expect(marked % 1000).toBe(0)
    expect(Math.abs(marked - before)).toBeLessThan(5000)

    await tickers.unmark(ticker.toLowerCase(), '30m')
    expect(await tickers.get(ticker)).toEqual({ backfilled30m: false, backfilled1h: true, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: null })
    expect((await repos.priceBarRepo.status()).find((r) => r.ticker === ticker)).toMatchObject({ source: 'owner', backfilled30m: false, backfilled1h: true })
    await tickers.markBackfilled(ticker, '30m')
    await tickers.unmark(ticker, '1h')
    expect(await tickers.get(ticker)).toEqual({ backfilled30m: true, backfilled1h: false, backfilled30mAt: expect.any(Number), held: false, heldThrough: null, askedAt: null, restartedOn: null })
    await tickers.unmark(freshTicker(), '30m')
  })

  test('hold stamps the ticker once and keeps its marks and source; release ends it; a ticker with no row gets one with the source run', async () => {
    const ticker = freshTicker()
    const { tickers, status } = repos.priceBarRepo
    expect(await tickers.get(ticker)).toBeNull()
    await tickers.hold(ticker.toLowerCase())
    expect(await tickers.get(ticker)).toEqual({ backfilled30m: false, backfilled1h: false, backfilled30mAt: null, held: true, heldThrough: null, askedAt: null, restartedOn: null })
    expect((await status()).find((r) => r.ticker === ticker)).toMatchObject({ source: 'run', held: true })
    const [first] = await db.select({ at: s.priceBarTickers.heldAt }).from(s.priceBarTickers).where(inArray(s.priceBarTickers.ticker, [ticker]))
    expect(first!.at).not.toBeNull()

    // a second hold keeps the time of the first
    await db.update(s.priceBarTickers).set({ heldAt: '2026-01-02 03:04:05' }).where(inArray(s.priceBarTickers.ticker, [ticker]))
    await tickers.hold(ticker)
    const [again] = await db.select({ at: s.priceBarTickers.heldAt }).from(s.priceBarTickers).where(inArray(s.priceBarTickers.ticker, [ticker]))
    expect(again!.at).toBe('2026-01-02 03:04:05')

    await tickers.release(ticker.toLowerCase())
    expect(await tickers.get(ticker)).toMatchObject({ held: false })
    expect((await status()).find((r) => r.ticker === ticker)).toMatchObject({ held: false })
    await tickers.release(freshTicker())
  })

  test('hold leaves the source and the backfill marks of an existing row, and survives a new repository object over the same database (a restart)', async () => {
    const ticker = freshTicker()
    await repos.priceBarRepo.tickers.ensure(ticker, 'owner')
    await repos.priceBarRepo.tickers.markBackfilled(ticker, '30m')
    await repos.priceBarRepo.tickers.hold(ticker)
    const restarted = getRepos(db)
    expect(await restarted.priceBarRepo.tickers.get(ticker)).toEqual({ backfilled30m: true, backfilled1h: false, backfilled30mAt: expect.any(Number), held: true, heldThrough: null, askedAt: null, restartedOn: null })
    expect((await restarted.priceBarRepo.status()).find((r) => r.ticker === ticker)).toMatchObject({ source: 'owner', held: true, backfilled30m: true })
    await repos.priceBarRepo.tickers.unmark(ticker, '30m')
    expect(await restarted.priceBarRepo.tickers.get(ticker)).toMatchObject({ held: true })
  })
})
