import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { eq, sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import { calendarSplit, splitCalendarCases } from './split-calendar-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// the table is read as a whole (`isEmpty`), so this suite runs on its own scratch database, as the vision janitor's does
describeIf('split calendar repository (db)', () => {
  const SCRATCH = `st_calendar_${Date.now().toString(36)}_${process.pid.toString(36)}`
  let parent: Awaited<ReturnType<typeof getDb>> | undefined
  let scratch: Awaited<ReturnType<typeof getDb>> | undefined
  let repos: ReturnType<typeof getRepos>
  let created = false

  beforeAll(async () => {
    if (!/^st_calendar_[a-z0-9]+_[a-z0-9]+$/.test(SCRATCH)) throw new Error(`unexpected scratch db name '${SCRATCH}'`)
    const url = new URL(process.env.TEST_DATABASE_URL!)
    parent = await getDb(url.toString())
    await parent.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    created = true
    url.pathname = `/${SCRATCH}`
    scratch = await getDb(url.toString())
    await applyMigrations(scratch)
    repos = getRepos(scratch)
  })

  afterAll(async () => {
    try {
      if (created) await parent!.$client.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
    } finally {
      await scratch?.$client.end()
      await parent?.$client.end()
    }
  })

  let seq = 0
  const ticker = () => `SC${seq++}`

  test('isEmpty is true for an empty table', async () => {
    expect(await repos.splitCalendarRepo.isEmpty()).toBe(true)
  })

  splitCalendarCases(() => ({
    repo: repos.splitCalendarRepo,
    ticker,
    age: async (id) => {
      await scratch!.update(s.splitCalendar)
        .set({ firstSeenAt: sql`${s.splitCalendar.firstSeenAt} - interval 1 hour`, lastSeenAt: sql`${s.splitCalendar.lastSeenAt} - interval 1 hour` })
        .where(eq(s.splitCalendar.id, id))
    },
  }))

  test('the instants are read as epoch milliseconds whatever the connection\'s time zone', async () => {
    const t = ticker()
    await repos.splitCalendarRepo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10')])
    const [row] = await scratch!.select({ at: sql<string>`unix_timestamp(${s.splitCalendar.firstSeenAt}) * 1000` }).from(s.splitCalendar).where(eq(s.splitCalendar.ticker, t))
    expect((await repos.splitCalendarRepo.listForTicker(t))[0]!.firstSeenAt).toBe(Number(row!.at))
  })

  test('a row is unique by source, ticker and day: two rows of the answer for one key are one row', async () => {
    const t = ticker()
    await repos.splitCalendarRepo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10'), calendarSplit(t, '2026-12-10', { numerator: 3, ratioText: '3 : 1' })])
    expect(await repos.splitCalendarRepo.listForTicker(t)).toMatchObject([{ numerator: 3, ratioText: '3 : 1' }])
  })

  describe('asked_at of a price bar ticker', () => {
    const bars = () => repos.priceBarRepo
    const evidence = { compared: 10, differed: 10, factorPpm: 500_000, through: null }
    const row = async (t: string) => (await bars().status()).find((r) => r.ticker === t)!
    const heldTicker = async () => {
      const t = ticker()
      await bars().tickers.ensure(t, 'owner')
      await bars().tickers.hold(t, evidence)
      return t
    }

    test('markAsked stamps it, in epoch milliseconds, on status and get; a ticker with no row is left alone', async () => {
      const t = await heldTicker()
      expect((await row(t)).askedAt).toBeNull()
      expect((await bars().tickers.get(t))!.askedAt).toBeNull()
      await bars().tickers.markAsked(t.toLowerCase())
      const at = (await row(t)).askedAt!
      expect(Math.abs(at - Date.now())).toBeLessThan(60_000)
      expect((await bars().tickers.get(t))!.askedAt).toBe(at)
      await bars().tickers.markAsked(ticker())
      expect(await bars().tickers.get(ticker())).toBeNull()
    })

    test('release clears it', async () => {
      const t = await heldTicker()
      await bars().tickers.markAsked(t)
      await bars().tickers.release(t)
      expect((await row(t)).askedAt).toBeNull()
    })

    test('restart clears it', async () => {
      const t = await heldTicker()
      await bars().tickers.markAsked(t)
      expect(await bars().restart(t, '2026-12-16')).toBe('restarted')
      expect((await row(t)).askedAt).toBeNull()
    })

    test('a hold on a ticker that is not held clears an old asked_at; a hold on a held ticker leaves it', async () => {
      const t = await heldTicker()
      await bars().tickers.markAsked(t)
      const at = (await row(t)).askedAt
      await bars().tickers.hold(t, evidence)
      await bars().tickers.hold(t)
      expect((await row(t)).askedAt).toBe(at)
      // an old stamp on a ticker that is not held (the row as it is when the stamp was never cleared)
      await bars().tickers.release(t)
      await scratch!.update(s.priceBarTickers).set({ askedAt: '2026-01-02 03:04:05' }).where(eq(s.priceBarTickers.ticker, t))
      expect((await row(t)).askedAt).not.toBeNull()
      await bars().tickers.hold(t, evidence)
      expect((await row(t)).askedAt).toBeNull()
      expect((await row(t)).held).toBe(true)
    })

    test('status and get answer restartedOn, null until a restart', async () => {
      const t = await heldTicker()
      expect((await row(t)).restartedOn).toBeNull()
      expect((await bars().tickers.get(t))!.restartedOn).toBeNull()
      await bars().restart(t, '2026-12-16')
      expect((await row(t)).restartedOn).toBe('2026-12-16')
      expect((await bars().tickers.get(t))!.restartedOn).toBe('2026-12-16')
    })
  })
})
