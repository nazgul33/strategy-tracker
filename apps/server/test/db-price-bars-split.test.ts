import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { describeIf } from './db-gate'
import { and, eq, inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { adjustBarsBefore } from '../src/db/price-bar-adjust'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { candle } from './price-bar-fixture'
import { freshBarTicker } from './price-bar-ticker'
import { recordSplit } from './price-seed'
import { deferred, never } from './deferred'

const SPLIT_DAY = '2026-12-15'

describeIf('a recorded split adjusts the stored price bars (real repos)', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const used: string[] = []
  const freshTicker = () => freshBarTicker('PQ', used)
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    await db.delete(s.priceSplits).where(inArray(s.priceSplits.ticker, used))
    await db.delete(s.priceHistory).where(inArray(s.priceHistory.ticker, used))
    used.length = 0
  })

  const split = (ticker: string, numerator: number, denominator: number, effectiveOn = SPLIT_DAY) => ({ ticker, effectiveOn, numerator, denominator })
  const seed = (ticker: string, bars = [candle('2026-12-14', 0), candle('2026-12-14', 1, { session: 'post' }), candle(SPLIT_DAY, 0), candle('2026-12-16', 0)]) =>
    repos.priceBarRepo.store(ticker, '30m', bars, '2026-12-16', '')
  const pick = async (ticker: string, size: '30m' | '1h' = '30m') =>
    (await db.select().from(s.priceBars).where(and(eq(s.priceBars.ticker, ticker), eq(s.priceBars.barSize, size))).orderBy(s.priceBars.startAt))
      .map((r) => ({ day: r.tradeDate, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume }))

  test('a 2-for-1 split halves the prices before its day, doubles their volume and leaves its own day alone', async () => {
    const ticker = freshTicker()
    await seed(ticker)
    expect(await recordSplit(db, split(ticker.toLowerCase(), 2, 1), [])).toBe('recorded')
    const half = { open: 100_000n, high: 105_000n, low: 95_000n, close: 100_000n, volume: 2_000n }
    const whole = { open: 200_000n, high: 210_000n, low: 190_000n, close: 200_000n, volume: 1_000n }
    expect(await pick(ticker)).toEqual([{ day: '2026-12-14', ...half }, { day: '2026-12-14', ...half }, { day: SPLIT_DAY, ...whole }, { day: '2026-12-16', ...whole }])
  })

  test('both sizes of the ticker are adjusted and another ticker is not', async () => {
    const [a, b] = [freshTicker(), freshTicker()]
    await seed(a)
    await repos.priceBarRepo.store(a, '1h', [candle('2026-12-14', 0)], '2026-12-16', '')
    await seed(b)
    await recordSplit(db, split(a, 2, 1), [])
    expect((await pick(a, '1h'))[0]).toMatchObject({ close: 100_000n, volume: 2_000n })
    expect((await pick(b))[0]).toMatchObject({ close: 200_000n, volume: 1_000n })
  })

  test('a 1-for-10 reverse split multiplies the prices by 10 and divides the volume, rounding it down', async () => {
    const ticker = freshTicker()
    await seed(ticker, [candle('2026-12-14', 0, { open: 12_345n, high: 12_346n, low: 12_344n, close: 12_345n, volume: 15n })])
    await recordSplit(db, split(ticker, 1, 10), [])
    expect(await pick(ticker)).toEqual([{ day: '2026-12-14', open: 123_450n, high: 123_460n, low: 123_440n, close: 123_450n, volume: 1n }])
  })

  test('prices round half up to the myriadth and volume rounds down', async () => {
    const ticker = freshTicker()
    const at = (i: number, close: bigint, volume: bigint) => candle('2026-12-14', i, { open: close, high: close, low: close, close, volume })
    await seed(ticker, [at(0, 1n, 1n), at(1, 3n, 5n), at(2, 2n, 0n), at(3, 5n, 7n), at(4, 4n, 3n)])
    await recordSplit(db, split(ticker, 2, 1), [])
    expect((await pick(ticker)).map((r) => [r.close, r.open, r.high, r.low, r.volume])).toEqual([[1n, 1n, 1n, 1n, 2n], [2n, 2n, 2n, 2n, 10n], [1n, 1n, 1n, 1n, 0n], [3n, 3n, 3n, 3n, 14n], [2n, 2n, 2n, 2n, 6n]])
    const third = freshTicker()
    await seed(third, [at(0, 5n, 5n), at(1, 7n, 4n), at(2, 100n, 9n)])
    await recordSplit(db, split(third, 3, 2), [])
    // 5 * 2 / 3 = 3.33 -> 3; 7 * 2 / 3 = 4.67 -> 5; 100 * 2 / 3 = 66.67 -> 67; volume 5 * 3 / 2 = 7.5 -> 7, 4 -> 6, 9 -> 13
    expect((await pick(third)).map((r) => [r.close, r.volume])).toEqual([[3n, 7n], [5n, 6n], [67n, 13n]])
  })

  test('the largest figures the columns hold are adjusted without overflow', async () => {
    const ticker = freshTicker()
    const big = 9_000_000_000n // 900,000 USD
    await seed(ticker, [candle('2026-12-14', 0, { open: big, high: big, low: big, close: big, volume: 10_000_000_000n })])
    await recordSplit(db, split(ticker, 1, 1_000_000), [])
    expect(await pick(ticker)).toEqual([{ day: '2026-12-14', open: big * 1_000_000n, high: big * 1_000_000n, low: big * 1_000_000n, close: big * 1_000_000n, volume: 10_000n }])
    const other = freshTicker()
    await seed(other, [candle('2026-12-14', 0, { open: big, high: big, low: big, close: big, volume: 10_000_000_000n })])
    await recordSplit(db, split(other, 1_000_000, 1), [])
    expect(await pick(other)).toEqual([{ day: '2026-12-14', open: 9_000n, high: 9_000n, low: 9_000n, close: 9_000n, volume: 10_000_000_000_000_000n }])
  })

  test('a ratio with a zero or a fraction is refused and no bar changes', async () => {
    const ticker = freshTicker()
    await seed(ticker)
    const before = await pick(ticker)
    for (const [numerator, denominator] of [[0, 1], [1, 0], [1.5, 1], [2, 0.5]]) {
      await expect(adjustBarsBefore(db, split(ticker, numerator!, denominator!))).rejects.toThrow('two positive whole numbers')
    }
    expect(await pick(ticker)).toEqual(before)
  })

  test('the same split recorded again (exists) changes nothing', async () => {
    const ticker = freshTicker()
    await seed(ticker)
    await recordSplit(db, split(ticker, 2, 1), [])
    const after = await pick(ticker)
    expect(await recordSplit(db, split(ticker, 2, 1), [])).toBe('exists')
    expect(await recordSplit(db, split(ticker, 4, 1), [])).toBe('exists')
    expect(await pick(ticker)).toEqual(after)
  })

  test('an owner split changes no bar; the provider split that replaces it adjusts once', async () => {
    const ticker = freshTicker()
    await seed(ticker)
    await repos.priceSplitRepo.recordOwner(split(ticker, 3, 2))
    expect((await pick(ticker))[0]).toMatchObject({ close: 200_000n, volume: 1_000n })
    expect(await recordSplit(db, split(ticker, 2, 1), [])).toBe('replaced-owner')
    expect((await pick(ticker))[0]).toMatchObject({ close: 100_000n, volume: 2_000n })
    expect(await repos.priceSplitRepo.listForTicker(ticker)).toMatchObject([{ numerator: 2, denominator: 1, source: 'provider' }])
  })

  test('a second split adjusts the days before it, those already adjusted for the first included', async () => {
    const ticker = freshTicker()
    await seed(ticker, [candle('2026-12-01', 0), candle('2026-12-14', 0)])
    await recordSplit(db, split(ticker, 2, 1, '2026-12-10'), [])
    await recordSplit(db, split(ticker, 2, 1, SPLIT_DAY), [])
    expect((await pick(ticker)).map((r) => r.close)).toEqual([50_000n, 100_000n])
  })

  test('a record whose transaction fails leaves the bars and the split as they were', async () => {
    const ticker = freshTicker()
    await seed(ticker)
    const before = await pick(ticker)
    const broken = [{ ticker, tradeDate: 'not-a-date', open: 1n, high: 1n, low: 1n, close: 1n }]
    await expect(recordSplit(db, split(ticker, 2, 1), broken)).rejects.toThrow()
    expect(await pick(ticker)).toEqual(before)
    expect(await repos.priceSplitRepo.listForTicker(ticker)).toEqual([])
  })

  describe('a split and a store of the same ticker at the same time', () => {
    const settle = async (outcomes: Promise<unknown>[]) => (await Promise.allSettled(outcomes)).map((o) => (o.status === 'fulfilled' ? o.value : o.reason))

    test('a store that waits on an uncommitted split answers splits-changed and writes nothing', async () => {
      const ticker = freshTicker()
      const { promise: written, release: recorded } = deferred()
      const { promise: gate, release: commit } = deferred()
      const recording = db.transaction(async (tx) => {
        await tx.insert(s.priceSplits).values({ ...split(ticker, 2, 1), source: 'provider' })
        await adjustBarsBefore(tx, split(ticker, 2, 1))
        recorded()
        await gate
      })
      await written
      const storing = repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-14', 0)], '2026-12-16', '')
      try {
        expect(await Promise.race([storing, never(300)])).toBe('pending')
      } finally {
        commit()
      }
      await recording
      expect(await storing).toBe('splits-changed')
      expect(await pick(ticker)).toEqual([])
    })

    test('a split that waits on a store (no split row yet) is recorded after it, and adjusts the rows the store wrote', async () => {
      const ticker = freshTicker()
      const { promise: locked, release: read } = deferred()
      const { promise: gate, release: commit } = deferred()
      // what store does: read the ticker's split rows with a lock, then write its bars
      const storing = db.transaction(async (tx) => {
        await tx.select().from(s.priceSplits).where(eq(s.priceSplits.ticker, ticker)).for('update')
        read()
        await gate
        await tx.insert(s.priceBars).values({ ticker, barSize: '30m', startAt: 1_000, tradeDate: '2026-12-14', session: 'regular', open: 200_000n, high: 200_000n, low: 200_000n, close: 200_000n, volume: 10n })
      })
      await locked
      const recording = recordSplit(db, split(ticker, 2, 1), [])
      try {
        expect(await Promise.race([recording, never(300)])).toBe('pending')
      } finally {
        commit()
      }
      await storing
      expect(await recording).toBe('recorded')
      expect(await pick(ticker)).toMatchObject([{ close: 100_000n, volume: 20n }])
    })

    test('whichever comes first, the bars end in post-split terms or are not stored', async () => {
      const results: string[] = []
      for (let round = 0; round < 12; round++) {
        const ticker = freshTicker()
        await seed(ticker, [candle('2026-12-13', 0)])
        const bars = [candle('2026-12-14', 0), candle('2026-12-14', 1)]
        const [stored, recorded] = await settle([
          repos.priceBarRepo.store(ticker, '30m', bars, '2026-12-16', ''),
          recordSplit(db, split(ticker, 2, 1), []),
        ])
        expect(recorded).toBe('recorded')
        const rows = await pick(ticker)
        if (stored === 'stored') expect(rows.map((r) => r.close)).toEqual([100_000n, 100_000n, 100_000n])
        else {
          expect(stored).toBe('splits-changed')
          expect(rows.map((r) => r.close)).toEqual([100_000n])
        }
        results.push(String(stored))
      }
      expect(results).toHaveLength(12)
    })
  })
})
