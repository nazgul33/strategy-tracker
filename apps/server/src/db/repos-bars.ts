import { eq, and, gte, lte, isNotNull, inArray, sql, getTableColumns } from 'drizzle-orm'
import * as s from './schema'
import type { Db, DbOrTx } from './db-type'
import type { PriceSplitRepo, PriceSplitRow } from '../domain/repo-types'
import { adjustBarsBefore } from './price-bar-adjust'
import { writeClosing } from './repos-ib-settle'

// Tickers arrive from many places (DB rows, client query params, Yahoo bars);
// price_history keys must be canonical or the cache would fragment.
export function normTicker(t: unknown): string {
  return String(t).trim().toUpperCase().slice(0, 16)
}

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

// Exponential deadlock backoff: attempts 1..4 wait 5, 10, 20, 40 ms plus 0-4 ms
// of jitter. The table is defined for those attempts only (the caller gives up
// after attempt 4); out-of-range attempts are clamped into it.
export function deadlockBackoffMs(attempt: number, random: () => number = Math.random): number {
  const a = Math.max(1, Math.min(attempt, 4))
  return 5 * 2 ** (a - 1) + Math.floor(random() * 5)
}

export type BarRow = { ticker: string; tradeDate: string; open: bigint; high: bigint; low: bigint; close: bigint }

// A split can hand in years of bars at once; they are written this many rows per statement.
const SPLIT_BAR_CHUNK = 500

// Full OHLC rows; also upgrades a legacy close-only row in place.
async function upsertBarRows(q: DbOrTx, rows: BarRow[]): Promise<void> {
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

export function getBarRepos(
  db: Db,
  opts: { sleep?: (ms: number) => Promise<void>; random?: () => number } = {},
) {
  const sleep = opts.sleep ?? Bun.sleep
  const random = opts.random ?? Math.random
  const priceHistoryRepo = {
    // Idempotent by (ticker, tradeDate): refetching a day overwrites its close.
    async upsertMany(rows: { ticker: string; tradeDate: string; close: bigint }[]): Promise<number> {
      if (!rows.length) return 0
      await db.insert(s.priceHistory).values(
        rows.map((r) => ({ ticker: normTicker(r.ticker), tradeDate: r.tradeDate, close: r.close })),
      ).onDuplicateKeyUpdate({ set: { close: sql`values(${s.priceHistory.close})` } })
      return rows.length
    },
    // The close of a day and, when `high` is a value, its high. A stored high is never emptied; open and low are left as they are.
    async upsertClose(row: { ticker: string; tradeDate: string; close: bigint; high?: bigint | null }): Promise<void> {
      const high = row.high ?? null
      await db.insert(s.priceHistory).values({ ticker: normTicker(row.ticker), tradeDate: row.tradeDate, close: row.close, high }).onDuplicateKeyUpdate({
        set: { close: sql`values(${s.priceHistory.close})`, ...(high === null ? {} : { high: sql`values(${s.priceHistory.high})` }) },
      })
    },
    async upsertBars(rows: BarRow[]): Promise<number> {
      if (!rows.length) return 0
      await upsertBarRows(db, rows)
      return rows.length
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

  const splitAt = (ticker: string, effectiveOn: string) => and(eq(s.priceSplits.ticker, normTicker(ticker)), eq(s.priceSplits.effectiveOn, effectiveOn))
  const priceSplitRepo = {
    async listForTicker(ticker): Promise<PriceSplitRow[]> {
      // the time of the record is read as epoch milliseconds by the database, so that the connection's time zone does not matter
      const rows = await db.select({ ...getTableColumns(s.priceSplits), recordedAtMs: sql<string | number>`unix_timestamp(${s.priceSplits.recordedAt}) * 1000` })
        .from(s.priceSplits).where(eq(s.priceSplits.ticker, normTicker(ticker))).orderBy(s.priceSplits.effectiveOn)
      return rows.map((r) => ({ ...r, recordedAtMs: Number(r.recordedAtMs) }))
    },
    async record(split, bars, lastCloseRef): ReturnType<PriceSplitRepo['record']> {
      const ticker = normTicker(split.ticker)
      const at = splitAt(ticker, split.effectiveOn)
      const provider = { numerator: split.numerator, denominator: split.denominator, source: 'provider' as const }
      for (let attempt = 1; ; attempt++) {
        try {
          return await db.transaction(async (tx) => {
            // The locking read is what tells the outcomes apart: a second writer of the same split waits here and then finds the provider's row.
            const [existing] = await tx.select({ source: s.priceSplits.source }).from(s.priceSplits).where(at).for('update')
            if (existing?.source === 'provider') return 'exists'
            if (existing) await tx.update(s.priceSplits).set(provider).where(at)
            else await tx.insert(s.priceSplits).values({ ticker, effectiveOn: split.effectiveOn, ...provider })
            // an owner's split (recordOwner) moves no price; the provider's split puts the stored candles of the days before it into its terms
            await adjustBarsBefore(tx, { ...split, ticker })
            for (let i = 0; i < bars.length; i += SPLIT_BAR_CHUNK) await upsertBarRows(tx, bars.slice(i, i + SPLIT_BAR_CHUNK))
            if (lastCloseRef) {
              await tx.update(s.ibReferencePrices).set({ price: lastCloseRef.price }).where(and(
                eq(s.ibReferencePrices.ticker, ticker), eq(s.ibReferencePrices.tradeDate, lastCloseRef.tradeDate), eq(s.ibReferencePrices.source, 'last-close'),
              ))
            }
            return existing ? 'replaced-owner' : 'recorded'
          })
        } catch (e) {
          // With no row to lock, two first writers of the same split both pass the read on compatible gap locks and
          // deadlock on the insert. The one rolled back tries again and finds the other's row.
          if (!isDeadlock(e) || attempt >= 5) throw e
          await sleep(deadlockBackoffMs(attempt, random))
        }
      }
    },
    async recordOwner(split, answer?) {
      const row = { ticker: normTicker(split.ticker), effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, source: 'owner' as const }
      if (answer === undefined) {
        const [res] = await db.insert(s.priceSplits).ignore().values(row)
        return { recorded: res.affectedRows > 0, correctionId: null }
      }
      return db.transaction(async (tx) => {
        const [res] = await tx.insert(s.priceSplits).ignore().values(row)
        if (res.affectedRows === 0) return { recorded: false, correctionId: null }
        const { entry, replaceId, closing } = answer
        if (replaceId !== null) await tx.delete(s.ibCorrections).where(and(eq(s.ibCorrections.id, replaceId), eq(s.ibCorrections.runId, entry.runId)))
        const [inserted] = await tx.insert(s.ibCorrections).values(entry)
        if (closing !== undefined) await writeClosing(tx, entry.runId, closing)
        return { recorded: true, correctionId: inserted.insertId }
      })
    },
    async mergeOwner(ticker, ownerOn, providerOn, moves, close?) {
      return db.transaction(async (tx) => {
        const [res] = await tx.delete(s.priceSplits).where(and(splitAt(ticker, ownerOn), eq(s.priceSplits.source, 'owner')))
        if (res.affectedRows === 0) return false
        if (moves.length > 0) await tx.update(s.ibCorrections).set({ effectiveOn: providerOn }).where(inArray(s.ibCorrections.id, [...moves]))
        if (close !== undefined) await writeClosing(tx, close.runId, close.closing)
        return true
      })
    },
    async keepApart(ticker, ownerOn) {
      const [res] = await db.update(s.priceSplits).set({ keptApart: true }).where(and(splitAt(ticker, ownerOn), eq(s.priceSplits.source, 'owner')))
      return res.affectedRows > 0
    },
    async removeOwner(ticker, effectiveOn, close?) {
      const remove = async (q: DbOrTx) => {
        const [res] = await q.delete(s.priceSplits).where(and(splitAt(ticker, effectiveOn), eq(s.priceSplits.source, 'owner')))
        return res.affectedRows > 0
      }
      if (close === undefined) return remove(db)
      return db.transaction(async (tx) => {
        if (!(await remove(tx))) return false
        await writeClosing(tx, close.runId, close.closing)
        return true
      })
    },
  } satisfies PriceSplitRepo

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

  return { priceHistoryRepo, barCoverageRepo, priceSplitRepo }
}
