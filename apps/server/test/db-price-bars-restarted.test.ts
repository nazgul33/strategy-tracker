import { describe, test, expect, beforeAll, afterEach, spyOn } from 'bun:test'
import { and, eq, inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { candle } from './price-bar-fixture'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const SPLIT_DAY = '2026-12-15'
const never = (ms: number) => new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))

// "Start again" keeps its day (`restarted_on`); a provider's split dated on or before it adjusts none of the ticker's candles
describeIf('a split recorded after "Start again" (real repos)', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const used: string[] = []
  const freshTicker = () => {
    const t = 'PR' + `${Date.now()}${seq++}`.slice(-10)
    used.push(t)
    return t
  }
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    await db.delete(s.priceBarTickers).where(inArray(s.priceBarTickers.ticker, used))
    await db.delete(s.priceSplits).where(inArray(s.priceSplits.ticker, used))
    used.length = 0
  })

  const split = (ticker: string, effectiveOn = SPLIT_DAY) => ({ ticker, effectiveOn, numerator: 2, denominator: 1 })
  const closes = async (ticker: string) =>
    (await db.select().from(s.priceBars).where(eq(s.priceBars.ticker, ticker)).orderBy(s.priceBars.barSize, s.priceBars.startAt)).map((r) => r.close)
  const restartedOn = async (ticker: string) => (await db.select().from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, ticker)))[0]?.restartedOn
  // a ticker that was started again on `day` and has candles of two days before the split (fetched after the restart)
  async function started(ticker: string, day: string | null) {
    await repos.priceBarRepo.tickers.ensure(ticker, 'owner')
    if (day !== null) {
      await repos.priceBarRepo.tickers.hold(ticker)
      expect(await repos.priceBarRepo.restart(ticker, day)).toBe('restarted')
    }
    await repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-14', 0), candle('2026-12-14', 1)], '2026-12-16', '')
    await repos.priceBarRepo.store(ticker, '1h', [candle('2026-12-14', 0)], '2026-12-16', '')
  }

  describe('restart', () => {
    test('writes the day it is given, and nothing clears it: a hold, a release and ensure leave it, a second restart replaces it', async () => {
      const ticker = freshTicker()
      await repos.priceBarRepo.tickers.hold(ticker)
      expect(await restartedOn(ticker)).toBeNull()
      expect(await repos.priceBarRepo.restart(ticker, '2026-12-14')).toBe('restarted')
      expect(await restartedOn(ticker)).toBe('2026-12-14')
      await repos.priceBarRepo.tickers.hold(ticker, { compared: 10, differed: 10, factorPpm: 500_000, through: '2026-12-10' })
      await repos.priceBarRepo.tickers.release(ticker)
      await repos.priceBarRepo.tickers.ensure(ticker, 'run')
      expect(await restartedOn(ticker)).toBe('2026-12-14')
      await repos.priceBarRepo.tickers.hold(ticker)
      expect(await repos.priceBarRepo.restart(ticker, '2026-12-17')).toBe('restarted')
      expect(await restartedOn(ticker)).toBe('2026-12-17')
    })

    test('a ticker that is not held keeps its day: not-held changes nothing', async () => {
      const ticker = freshTicker()
      await repos.priceBarRepo.tickers.ensure(ticker, 'owner')
      expect(await repos.priceBarRepo.restart(ticker, '2026-12-17')).toBe('not-held')
      expect(await restartedOn(ticker)).toBeNull()
    })
  })

  describe('record', () => {
    test('a split dated on the day of the restart or before it adjusts none of the ticker\'s candles of either size, and is recorded as always; one line says so', async () => {
      for (const restartDay of [SPLIT_DAY, '2026-12-16']) {
        const ticker = freshTicker()
        await started(ticker, restartDay)
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        try {
          expect(await repos.priceSplitRepo.record(split(ticker), [], null)).toBe('recorded')
          expect(warn.mock.calls.map((c) => c.join(' '))).toEqual([
            `[price-bars] split of ${SPLIT_DAY} not applied to ${ticker}'s candles: they were fetched after it was started again on ${restartDay}`,
          ])
        } finally { warn.mockRestore() }
        expect(await closes(ticker)).toEqual([200_000n, 200_000n, 200_000n])
        expect(await repos.priceBarRepo.providerSplitsKey(ticker)).toBe(`${SPLIT_DAY}:2/1`)
      }
    })

    test('a split dated after the restart adjusts as always', async () => {
      const ticker = freshTicker()
      await started(ticker, '2026-12-14')
      expect(await repos.priceSplitRepo.record(split(ticker), [], null)).toBe('recorded')
      expect(await closes(ticker)).toEqual([100_000n, 100_000n, 100_000n])
    })

    test('a ticker that was never started again, and a ticker with no row, adjust as always', async () => {
      const never_ = freshTicker()
      await started(never_, null)
      const noRow = freshTicker()
      await repos.priceBarRepo.store(noRow, '30m', [candle('2026-12-14', 0)], '2026-12-16', '')
      expect(await repos.priceSplitRepo.record(split(never_), [], null)).toBe('recorded')
      expect(await repos.priceSplitRepo.record(split(noRow), [], null)).toBe('recorded')
      expect(await closes(never_)).toEqual([100_000n, 100_000n, 100_000n])
      expect(await closes(noRow)).toEqual([100_000n])
    })

    test('another ticker\'s candles are adjusted whatever the first one\'s restart day is', async () => {
      const [a, b] = [freshTicker(), freshTicker()]
      await started(a, SPLIT_DAY)
      await started(b, null)
      await repos.priceSplitRepo.record(split(a), [], null)
      await repos.priceSplitRepo.record(split(b), [], null)
      expect(await closes(a)).toEqual([200_000n, 200_000n, 200_000n])
      expect(await closes(b)).toEqual([100_000n, 100_000n, 100_000n])
    })

    test('it reads the ticker\'s row with a lock before it touches a candle: a row locked by another transaction makes it wait, and it holds no candle lock meanwhile', async () => {
      const ticker = freshTicker()
      await started(ticker, null)
      let locked!: () => void
      const held = new Promise<void>((r) => { locked = r })
      let commit!: () => void
      const gate = new Promise<void>((r) => { commit = r })
      let candlesFree: string = 'pending'
      const other = db.transaction(async (tx) => {
        await tx.select().from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, ticker)).for('update')
        locked()
        await gate
        // were the candles updated first, record would hold their locks and wait for this one: this read would not answer
        candlesFree = await Promise.race([
          tx.select().from(s.priceBars).where(and(eq(s.priceBars.ticker, ticker), eq(s.priceBars.barSize, '30m'))).for('update').then(() => 'free' as const),
          never(1500),
        ])
      })
      await held
      const recording = repos.priceSplitRepo.record(split(ticker), [], null)
      try {
        expect(await Promise.race([recording, never(300)])).toBe('pending')
      } finally {
        commit()
      }
      await other
      expect(candlesFree).toBe('free')
      expect(await recording).toBe('recorded')
      expect(await closes(ticker)).toEqual([100_000n, 100_000n, 100_000n])
    })
  })
})
