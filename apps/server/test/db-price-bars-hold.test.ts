import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { and, eq, inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { candle, startOf } from './price-bar-fixture'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const never = (ms: number) => new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))

describeIf('price bar holds and restart on the real repos', () => {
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
    const t = 'PH' + `${Date.now()}${seq++}`.slice(-10)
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

  const holdOf = async (ticker: string) => (await repos.priceBarRepo.status()).find((r) => r.ticker === ticker)
  const bars = (ticker: string) => db.select().from(s.priceBars).where(eq(s.priceBars.ticker, ticker))

  describe('the evidence of a hold', () => {
    test('hold stores the figures; status answers them with the time of the hold in epoch milliseconds', async () => {
      const ticker = freshTicker()
      const before = Date.now()
      await repos.priceBarRepo.tickers.hold(ticker, { compared: 120, differed: 118, factorPpm: 500_000, through: null })
      const row = await holdOf(ticker)
      expect(row).toMatchObject({ held: true, hold: { compared: 120, differed: 118, factorPpm: 500_000 } })
      expect(Math.abs(row!.hold!.at - before)).toBeLessThan(60_000)
      expect(await repos.priceBarRepo.tickers.get(ticker)).toMatchObject({ held: true })
    })

    test('status answers the day the hold kept, and the time the ticker\'s row was made in epoch milliseconds', async () => {
      const ticker = freshTicker()
      const before = Date.now()
      await repos.priceBarRepo.tickers.hold(ticker, { compared: 20, differed: 18, factorPpm: 500_000, through: '2026-12-03' })
      const row = await holdOf(ticker)
      expect(row!.hold).toEqual({ at: expect.any(Number), compared: 20, differed: 18, factorPpm: 500_000, through: '2026-12-03' })
      expect(Math.abs(row!.createdAt - before)).toBeLessThan(60_000)
      await repos.priceBarRepo.tickers.hold(ticker)
      expect((await holdOf(ticker))!.hold!.through).toBe('2026-12-03')
      await repos.priceBarRepo.tickers.release(ticker)
      expect(await holdOf(ticker)).toMatchObject({ hold: null, createdAt: row!.createdAt })
    })

    test('a second hold keeps the time and replaces the figures; a hold with no evidence keeps the figures', async () => {
      const ticker = freshTicker()
      await repos.priceBarRepo.tickers.hold(ticker, { compared: 120, differed: 118, factorPpm: 500_000, through: null })
      await db.update(s.priceBarTickers).set({ heldAt: '2026-01-02 03:04:05' }).where(eq(s.priceBarTickers.ticker, ticker))
      const at = (await holdOf(ticker))!.hold!.at
      await repos.priceBarRepo.tickers.hold(ticker.toLowerCase(), { compared: 90, differed: 60, factorPpm: 1_800_000, through: null })
      expect((await holdOf(ticker))!.hold).toEqual({ at, compared: 90, differed: 60, factorPpm: 1_800_000, through: null })
      await repos.priceBarRepo.tickers.hold(ticker)
      expect((await holdOf(ticker))!.hold).toEqual({ at, compared: 90, differed: 60, factorPpm: 1_800_000, through: null })
    })

    test('a factor of no figure is stored as none', async () => {
      const ticker = freshTicker()
      await repos.priceBarRepo.tickers.hold(ticker, { compared: 0, differed: 0, factorPpm: null, through: null })
      expect((await holdOf(ticker))!.hold).toMatchObject({ compared: 0, differed: 0, factorPpm: null })
    })

    test('release clears the time and the figures', async () => {
      const ticker = freshTicker()
      await repos.priceBarRepo.tickers.hold(ticker, { compared: 120, differed: 118, factorPpm: 500_000, through: null })
      await repos.priceBarRepo.tickers.release(ticker)
      expect(await holdOf(ticker)).toMatchObject({ held: false, hold: null })
      const [row] = await db.select().from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, ticker))
      expect(row).toMatchObject({ heldAt: null, heldCompared: null, heldDiffered: null, heldFactorPpm: null, heldThrough: null })
      await repos.priceBarRepo.tickers.hold(ticker)
      expect((await holdOf(ticker))!.hold).toMatchObject({ compared: null, differed: null, factorPpm: null })
    })

    test('hold keeps the later of the days it kept, a null day leaves the stored one, and release clears it', async () => {
      const ticker = freshTicker()
      const figures = { compared: 10, differed: 10, factorPpm: 500_000 }
      const through = async () => (await repos.priceBarRepo.tickers.get(ticker))?.heldThrough
      await repos.priceBarRepo.tickers.hold(ticker, { ...figures, through: '2026-12-10' })
      expect(await through()).toBe('2026-12-10')
      await repos.priceBarRepo.tickers.hold(ticker, { ...figures, through: '2026-12-08' })
      expect(await through()).toBe('2026-12-10')
      await repos.priceBarRepo.tickers.hold(ticker, { ...figures, through: null })
      expect(await through()).toBe('2026-12-10')
      await repos.priceBarRepo.tickers.hold(ticker)
      expect(await through()).toBe('2026-12-10')
      await repos.priceBarRepo.tickers.hold(ticker, { ...figures, through: '2026-12-14' })
      expect(await through()).toBe('2026-12-14')
      await repos.priceBarRepo.tickers.release(ticker)
      expect(await through()).toBeNull()
      // a first hold with no day stores none, and a later one with a day takes it
      await repos.priceBarRepo.tickers.hold(ticker, { ...figures, through: null })
      expect(await through()).toBeNull()
      await repos.priceBarRepo.tickers.hold(ticker, { ...figures, through: '2026-12-09' })
      expect(await through()).toBe('2026-12-09')
    })

    test('a hold made before the figures were kept (the three null) answers null figures', async () => {
      const ticker = freshTicker()
      await db.insert(s.priceBarTickers).values({ ticker, source: 'run', heldAt: '2026-11-30 10:00:00' })
      const row = await holdOf(ticker)
      expect(row).toMatchObject({ held: true, hold: { compared: null, differed: null, factorPpm: null } })
      expect(typeof row!.hold!.at).toBe('number')
    })

    test('two first holds of one ticker at once both succeed: 20 pairs on two connections, each ticker held once', async () => {
      const other = await getDb(process.env.TEST_DATABASE_URL!)
      try {
        const second = getRepos(other)
        const tickers = Array.from({ length: 20 }, freshTicker)
        const before = Date.now()
        const calls = tickers.flatMap((t) => [
          repos.priceBarRepo.tickers.hold(t, { compared: 10, differed: 10, factorPpm: 500_000, through: null }),
          second.priceBarRepo.tickers.hold(t, { compared: 12, differed: 12, factorPpm: 500_000, through: null }),
        ])
        const outcomes = await Promise.allSettled(calls)
        expect(outcomes.filter((o) => o.status === 'rejected').map((o) => String((o as PromiseRejectedResult).reason))).toEqual([])
        const status = await repos.priceBarRepo.status()
        for (const t of tickers) {
          const rows = status.filter((r) => r.ticker === t)
          expect(rows).toHaveLength(1)
          expect(rows[0]).toMatchObject({ held: true, askedAt: null })
          expect(Math.abs(rows[0]!.hold!.at - before)).toBeLessThan(60_000)
        }
      } finally {
        await other.$client.end()
      }
    })

    test('a ticker that is not held answers hold null', async () => {
      const ticker = freshTicker()
      await repos.priceBarRepo.tickers.ensure(ticker, 'owner')
      expect(await holdOf(ticker)).toMatchObject({ held: false, hold: null })
    })
  })

  describe('restart', () => {
    const seedHeld = async (ticker: string) => {
      const r = repos.priceBarRepo
      await r.tickers.ensure(ticker, 'owner')
      await r.tickers.markBackfilled(ticker, '30m')
      await r.tickers.markBackfilled(ticker, '1h')
      await r.store(ticker, '30m', [candle('2026-12-14', 0), candle('2026-12-14', 1)], '2026-12-14', '')
      await r.store(ticker, '1h', [candle('2026-12-14', 0)], '2026-12-14', '')
      await r.tickers.hold(ticker, { compared: 120, differed: 118, factorPpm: 500_000, through: null })
    }

    test('a held ticker loses every candle of both sizes, the hold and both marks; another ticker is untouched', async () => {
      const [a, b] = [freshTicker(), freshTicker()]
      await seedHeld(a)
      await seedHeld(b)
      expect(await repos.priceBarRepo.restart(a.toLowerCase(), '2026-12-16')).toBe('restarted')
      expect(await bars(a)).toEqual([])
      expect(await bars(b)).toHaveLength(3)
      expect(await repos.priceBarRepo.tickers.get(a)).toEqual({ backfilled30m: false, backfilled1h: false, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: '2026-12-16' })
      expect(await holdOf(a)).toMatchObject({ source: 'owner', count30m: 0, count1h: 0, held: false, hold: null, backfilled30m: false, backfilled1h: false })
      expect(await repos.priceBarRepo.tickers.get(b)).toMatchObject({ backfilled30m: true, backfilled1h: true, held: true })
      expect((await holdOf(b))!.hold).toMatchObject({ compared: 120 })
    })

    test('it clears the day the hold kept', async () => {
      const ticker = freshTicker()
      await seedHeld(ticker)
      await repos.priceBarRepo.tickers.hold(ticker, { compared: 10, differed: 10, factorPpm: 500_000, through: '2026-12-10' })
      expect((await repos.priceBarRepo.tickers.get(ticker))!.heldThrough).toBe('2026-12-10')
      expect(await repos.priceBarRepo.restart(ticker, '2026-12-16')).toBe('restarted')
      expect((await repos.priceBarRepo.tickers.get(ticker))!.heldThrough).toBeNull()
    })

    test('a ticker that is not held answers not-held and loses nothing; an unknown ticker answers not-found', async () => {
      const ticker = freshTicker()
      await seedHeld(ticker)
      await repos.priceBarRepo.tickers.release(ticker)
      expect(await repos.priceBarRepo.restart(ticker, '2026-12-16')).toBe('not-held')
      expect(await bars(ticker)).toHaveLength(3)
      expect(await repos.priceBarRepo.tickers.get(ticker)).toMatchObject({ backfilled30m: true, backfilled1h: true })
      expect(await repos.priceBarRepo.restart(freshTicker(), '2026-12-16')).toBe('not-found')
    })

    test('it reads the ticker\'s split rows with a lock before it deletes: a split row locked by another transaction makes it wait, and it holds no candle lock meanwhile', async () => {
      const ticker = freshTicker()
      await seedHeld(ticker)
      await repos.priceSplitRepo.recordOwner({ ticker, effectiveOn: '2026-12-10', numerator: 2, denominator: 1 })
      let locked!: () => void
      const held = new Promise<void>((r) => { locked = r })
      let commit!: () => void
      const gate = new Promise<void>((r) => { commit = r })
      let candlesFree: string = 'pending'
      const other = db.transaction(async (tx) => {
        await tx.select().from(s.priceSplits).where(eq(s.priceSplits.ticker, ticker)).for('update')
        locked()
        await gate
        // were the candles deleted first, restart would hold their locks and wait for this one: this read would not answer
        candlesFree = await Promise.race([
          tx.select().from(s.priceBars).where(and(eq(s.priceBars.ticker, ticker), eq(s.priceBars.barSize, '30m'))).for('update').then(() => 'free' as const),
          never(1500),
        ])
      })
      await held
      const restarting = repos.priceBarRepo.restart(ticker, '2026-12-16')
      try {
        expect(await Promise.race([restarting, never(300)])).toBe('pending')
      } finally {
        commit()
      }
      await other
      expect(candlesFree).toBe('free')
      expect(await restarting).toBe('restarted')
      expect(await bars(ticker)).toEqual([])
    })

    test('candles stored after a restart are kept; nothing of the old terms is left', async () => {
      const ticker = freshTicker()
      await seedHeld(ticker)
      await repos.priceBarRepo.restart(ticker, '2026-12-16')
      await repos.priceBarRepo.store(ticker, '30m', [candle('2026-12-15', 0, { close: 100_000n })], '2026-12-15', '')
      expect((await bars(ticker)).map((r) => [r.startAt, r.close])).toEqual([[startOf('2026-12-15', 0), 100_000n]])
    })
  })
})
