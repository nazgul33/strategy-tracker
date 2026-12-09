import { eq, and, desc, gte, lte, isNotNull, inArray, sql } from 'drizzle-orm'
import type { ISODate } from '@st/core'
import * as s from './schema'
import type { Db, DbOrTx } from './db-type'

import { normTicker } from '../domain/ticker'

export { normTicker }

const DAY_MS = 86_400_000

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS)
}

// errno 1213 / ER_LOCK_DEADLOCK, either raw or wrapped by drizzle (error on `.cause`).
export function isDeadlock(e: unknown): boolean {
  for (const err of [e, (e as any)?.cause]) {
    if (err && ((err as any).errno === 1213 || (err as any).code === 'ER_LOCK_DEADLOCK')) return true
  }
  return false
}

// errno 1062 / ER_DUP_ENTRY, either raw or wrapped by drizzle (error on `.cause`).
export function isDuplicateKey(e: unknown): boolean {
  for (const err of [e, (e as any)?.cause]) {
    if (err && ((err as any).errno === 1062 || (err as any).code === 'ER_DUP_ENTRY')) return true
  }
  return false
}

// Exponential deadlock backoff: attempts 1..4 wait 5, 10, 20, 40 ms plus 0-4 ms
// of jitter. The table is defined for those attempts only (the caller gives up
// after attempt 4); out-of-range attempts are clamped into it.
export function deadlockBackoffMs(attempt: number, random: () => number = Math.random): number {
  const a = Math.max(1, Math.min(attempt, 4))
  return 5 * 2 ** (a - 1) + Math.floor(random() * 5)
}

export type BarRow = { ticker: string; tradeDate: string; open: bigint; high: bigint; low: bigint; close: bigint }

// A split can hand in years of bars at once; they are written this many rows per statement.
export const SPLIT_BAR_CHUNK = 500

// Full OHLC rows; also upgrades a legacy close-only row in place.
export async function upsertBarRows(q: DbOrTx, rows: BarRow[]): Promise<void> {
  await q.insert(s.priceHistory).values(
    rows.map((r) => ({ ticker: normTicker(r.ticker), tradeDate: r.tradeDate, open: r.open, high: r.high, low: r.low, close: r.close })),
  ).onDuplicateKeyUpdate({
    set: {
      open: sql`values(${s.priceHistory.open})`,
      high: sql`values(${s.priceHistory.high})`,
      low: sql`values(${s.priceHistory.low})`,
      close: sql`values(${s.priceHistory.close})`,
    },
  })
}

/** Told the dates (ascending, distinct) of a ticker (normalized) whose stored daily row a write made new or whose close or high it changed. */
export type DailyChanged = (ticker: string, dates: ISODate[]) => void

export function getBarRepos(
  db: Db,
  opts: { sleep?: (ms: number) => Promise<void>; random?: () => number; onDailyChanged?: DailyChanged } = {},
) {
  const sleep = opts.sleep ?? Bun.sleep
  const random = opts.random ?? Math.random
  const { onDailyChanged } = opts

  type Stored = Map<string, { close: bigint; high: bigint | null }>
  /** The stored close and high of the rows about to be written: one read per ticker. */
  const storedOf = async (ticker: string, dates: string[]): Promise<Stored> => {
    const rows = await db.select({ tradeDate: s.priceHistory.tradeDate, close: s.priceHistory.close, high: s.priceHistory.high }).from(s.priceHistory)
      .where(and(eq(s.priceHistory.ticker, ticker), inArray(s.priceHistory.tradeDate, dates)))
    return new Map(rows.map((r) => [r.tradeDate, { close: r.close, high: r.high }]))
  }
  /** Calls the hook with a ticker's changed dates; a hook that throws is logged and the write stands. */
  const report = (ticker: string, dates: string[]): void => {
    if (onDailyChanged === undefined || dates.length === 0) return
    try {
      onDailyChanged(ticker, [...new Set(dates)].sort())
    } catch (e) {
      console.error('[ib-after-closes] hook failed:', { ticker }, String(e))
    }
  }
  const myriads = (v: bigint): string => `${v / 10_000n}.${String(v % 10_000n).padStart(4, '0')}`
  /** One English line per stored close a write changed: `[closes] changed TICKER DATE OLD -> NEW (close|bars)`, the writer last. */
  const logChanged = (ticker: string, date: string, old: bigint, now: bigint, writer: 'close' | 'bars'): void => {
    console.log(`[closes] changed ${ticker} ${date} ${myriads(old)} -> ${myriads(now)} (${writer})`)
  }
  const priceHistoryRepo = {
    // Seeding only (the server tests, the e2e scripts): idempotent by (ticker, tradeDate), a repeated day overwrites its close.
    // It reports to no hook and logs nothing; no job writes closes through it.
    async upsertMany(rows: { ticker: string; tradeDate: string; close: bigint }[]): Promise<number> {
      if (!rows.length) return 0
      await db.insert(s.priceHistory).values(
        rows.map((r) => ({ ticker: normTicker(r.ticker), tradeDate: r.tradeDate, close: r.close })),
      ).onDuplicateKeyUpdate({ set: { close: sql`values(${s.priceHistory.close})` } })
      return rows.length
    },
    // The close of a day and, when `high` is a value, its high. A stored high is never emptied; open and low are left as they are.
    // With a hook (`onDailyChanged`) the hook is told the date when the row is new, its close differs or `high` is a value that differs.
    // A stored close that differs from the one written is logged (`logChanged`), whether or not a hook is wired.
    async upsertClose(row: { ticker: string; tradeDate: string; close: bigint; high?: bigint | null }): Promise<void> {
      const high = row.high ?? null
      const ticker = normTicker(row.ticker)
      const before = (await storedOf(ticker, [row.tradeDate])).get(row.tradeDate)
      await db.insert(s.priceHistory).values({ ticker, tradeDate: row.tradeDate, close: row.close, high }).onDuplicateKeyUpdate({
        set: { close: sql`values(${s.priceHistory.close})`, ...(high === null ? {} : { high: sql`values(${s.priceHistory.high})` }) },
      })
      if (before !== undefined && before.close !== row.close) logChanged(ticker, row.tradeDate, before.close, row.close, 'close')
      if (before === undefined || before.close !== row.close || (high !== null && before.high !== high)) report(ticker, [row.tradeDate])
    },
    // With a hook the hook is told, per ticker, the dates whose row is new or whose close or high differs (open and low are not compared).
    // A stored close that differs from the one written is logged per row, whether or not a hook is wired.
    async upsertBars(rows: BarRow[]): Promise<number> {
      if (!rows.length) return 0
      const tickers = [...new Set(rows.map((r) => normTicker(r.ticker)))]
      const before = new Map<string, Stored>()
      for (const ticker of tickers) {
        before.set(ticker, await storedOf(ticker, [...new Set(rows.filter((r) => normTicker(r.ticker) === ticker).map((r) => r.tradeDate))]))
      }
      await upsertBarRows(db, rows)
      for (const ticker of tickers) {
        const stored = before.get(ticker)!
        const mine = rows.filter((r) => normTicker(r.ticker) === ticker)
        for (const r of mine) {
          const old = stored.get(r.tradeDate)
          if (old !== undefined && old.close !== r.close) logChanged(ticker, r.tradeDate, old.close, r.close, 'bars')
        }
        report(ticker, mine.filter((r) => {
          const old = stored.get(r.tradeDate)
          return old === undefined || old.close !== r.close || old.high !== r.high
        }).map((r) => r.tradeDate))
      }
      return rows.length
    },
    // Inserts the given days that are not stored and never updates a stored one (a concurrent write that stored a day first wins).
    // The hook is told the dates inserted, once; answers them ascending. A date a concurrent writer stored between the read and the
    // insert is still reported (the no-op upsert keeps its row): accepted, the other writer reports it too and the hook is idempotent.
    async insertMissingCloses(ticker: string, rows: { date: string; close: bigint; high: bigint | null }[]): Promise<string[]> {
      if (!rows.length) return []
      const t = normTicker(ticker)
      const stored = await storedOf(t, rows.map((r) => r.date))
      const fresh = rows.filter((r) => !stored.has(r.date))
      if (!fresh.length) return []
      await db.insert(s.priceHistory).values(fresh.map((r) => ({ ticker: t, tradeDate: r.date, close: r.close, high: r.high })))
        .onDuplicateKeyUpdate({ set: { ticker: sql`${s.priceHistory.ticker}` } })
      const inserted = fresh.map((r) => r.date).sort()
      report(t, inserted)
      return inserted
    },
    async latestDate(ticker: string): Promise<string | null> {
      const rows = await db.select({ tradeDate: s.priceHistory.tradeDate }).from(s.priceHistory)
        .where(eq(s.priceHistory.ticker, normTicker(ticker))).orderBy(desc(s.priceHistory.tradeDate)).limit(1)
      return rows[0]?.tradeDate ?? null
    },
    async listForTicker(ticker: string, from?: string) {
      const where = from
        ? and(eq(s.priceHistory.ticker, normTicker(ticker)), gte(s.priceHistory.tradeDate, from))
        : eq(s.priceHistory.ticker, normTicker(ticker))
      return db.select().from(s.priceHistory).where(where).orderBy(s.priceHistory.tradeDate)
    },
    // Inclusive range, ascending; legacy close-only rows (null open/high/low) are skipped.
    async listBars(ticker: string, from: string, to: string): Promise<Omit<BarRow, 'ticker'>[]> {
      const rows = await db.select().from(s.priceHistory).where(and(
        eq(s.priceHistory.ticker, normTicker(ticker)),
        gte(s.priceHistory.tradeDate, from), lte(s.priceHistory.tradeDate, to),
        isNotNull(s.priceHistory.open), isNotNull(s.priceHistory.high), isNotNull(s.priceHistory.low),
      )).orderBy(s.priceHistory.tradeDate)
      return rows.flatMap((r) => r.open === null || r.high === null || r.low === null
        ? []
        : [{ tradeDate: r.tradeDate, open: r.open, high: r.high, low: r.low, close: r.close }])
    },
    async oldestDate(ticker: string): Promise<string | null> {
      const rows = await db.select({ tradeDate: s.priceHistory.tradeDate }).from(s.priceHistory)
        .where(eq(s.priceHistory.ticker, normTicker(ticker))).orderBy(s.priceHistory.tradeDate).limit(1)
      return rows[0]?.tradeDate ?? null
    },
  }

  const barCoverageRepo = {
    async list(ticker: string): Promise<{ fromDate: string; toDate: string }[]> {
      const rows = await db.select().from(s.barCoverage).where(eq(s.barCoverage.ticker, normTicker(ticker))).orderBy(s.barCoverage.fromDate)
      return rows.map((r) => ({ fromDate: r.fromDate, toDate: r.toDate }))
    },
    // Keeps the ticker's ranges merged: every stored range that overlaps or
    // touches [fromDate, toDate] (adjacent calendar days) is replaced by the union.
    // An inverted range is a caller bug and would persist a bogus coverage claim
    // that silently suppresses future fetches, so it throws instead.
    async add(ticker: string, fromDate: string, toDate: string): Promise<void> {
      if (fromDate > toDate) throw new Error(`bar coverage: inverted range ${fromDate}..${toDate} (from is after to)`)
      const t = normTicker(ticker)
      for (let attempt = 1; ; attempt++) {
        try {
          await db.transaction(async (tx) => {
            const rows: { id: number; fromDate: string; toDate: string }[] =
              await tx.select().from(s.barCoverage).where(eq(s.barCoverage.ticker, t)).for('update')
            let from = fromDate
            let to = toDate
            const absorbed: number[] = []
            for (const r of rows) {
              // Test against the ORIGINAL [fromDate, toDate], not the widening from/to.
              // This is only correct because stored ranges are kept pairwise
              // non-overlapping and non-adjacent (every add merges its neighbours): a
              // stored range that touches the widened union must already touch the
              // original bounds, or it would have been merged into a range we absorb.
              // Testing against the widened bounds would be order-dependent.
              // The FOR UPDATE read is what makes "pairwise non-overlapping and
              // non-adjacent" hold under concurrent writers.
              if (dayNumber(r.fromDate) <= dayNumber(toDate) + 1 && dayNumber(r.toDate) >= dayNumber(fromDate) - 1) {
                absorbed.push(r.id)
                if (r.fromDate < from) from = r.fromDate
                if (r.toDate > to) to = r.toDate
              }
            }
            if (absorbed.length) await tx.delete(s.barCoverage).where(inArray(s.barCoverage.id, absorbed))
            await tx.insert(s.barCoverage).values({ ticker: t, fromDate: from, toDate: to })
          })
          return
        } catch (e) {
          // With no rows to lock, InnoDB takes only (compatible) gap locks, so
          // first writers for a ticker can deadlock on insert; one always wins.
          // First writers for two different fresh tickers that land in the same
          // index gap can deadlock each other too. `add` must own its transaction:
          // called with a transaction handle, a deadlock would roll back the outer
          // transaction and the retry would run outside it.
          if (!isDeadlock(e) || attempt >= 5) throw e
          // jitter keeps two first writers from retrying in lockstep
          await sleep(deadlockBackoffMs(attempt, random))
        }
      }
    },
  }

  return { priceHistoryRepo, barCoverageRepo }
}
