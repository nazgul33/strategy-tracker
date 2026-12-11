import { sql } from 'drizzle-orm'
import * as s from '../src/db/schema'
import type { Db, DbOrTx } from '../src/db/db-type'
import { normTicker, type BarRow } from '../src/db/repos-bars'
import { retryDeadlocks } from '../src/db/retry-deadlocks'
import { makeSplitWriter } from '../src/db/split-writer'
import type { NewPriceSplit, PriceSplitRepo } from '../src/domain/repo-types'

export type SeedClose = { ticker: string; tradeDate: string; close: bigint }

/** What the in-memory fakes add to a price history repository: the seeding writer, which no production caller has. */
export type SeedsCloses = { upsertMany(rows: SeedClose[]): Promise<number> }

export type RecordedOutcome = 'recorded' | 'replaced-owner' | 'exists'

/** What the in-memory fakes add to a split repository: the single-row write of a provider's split, which no production caller has. */
export type RecordsSplits = { record(split: NewPriceSplit, bars: BarRow[]): Promise<RecordedOutcome> }

export type TestPriceSplitRepo = PriceSplitRepo & RecordsSplits

/**
 * Seeding only (the server tests, the e2e scripts): idempotent by (ticker, tradeDate), a repeated day overwrites its close.
 * It reports to no hook and logs nothing; no job writes closes through it.
 */
export async function seedPriceHistory(db: DbOrTx, rows: SeedClose[]): Promise<number> {
  if (!rows.length) return 0
  await db.insert(s.priceHistory).values(
    rows.map((r) => ({ ticker: normTicker(r.ticker), tradeDate: r.tradeDate, close: r.close })),
  ).onDuplicateKeyUpdate({ set: { close: sql`values(${s.priceHistory.close})` } })
  return rows.length
}

/**
 * The single-row write of a provider's split: no `price_history` row is adjusted (the caller's bars are the refreshed ones), `exists` for
 * any provider's row of that day, nothing amended. The split row, the candles adjusted and the bars upserted are written in one transaction;
 * an owner's row of that ticker and day is replaced (`replaced-owner`). A deadlock is retried as the repository's own writes are.
 */
export async function recordSplit(db: Db, split: NewPriceSplit, bars: BarRow[]): Promise<RecordedOutcome> {
  const { writeGroup } = makeSplitWriter(db, (run) => retryDeadlocks(run, Bun.sleep, Math.random))
  const [write] = await writeGroup(split.ticker, [split], bars, { historyFrom: null, amend: false })
  return write!.outcome as RecordedOutcome
}

/** The repositories of the e2e scripts, which seed closes through the one writer the tests use (`getRepos` itself has none). */
export type SeededRepos<R extends { priceHistoryRepo: object }> = Omit<R, 'priceHistoryRepo'> & { priceHistoryRepo: R['priceHistoryRepo'] & SeedsCloses }

export function seedingRepos<R extends { priceHistoryRepo: object }>(db: Db, repos: R): SeededRepos<R> {
  return { ...repos, priceHistoryRepo: { ...repos.priceHistoryRepo, upsertMany: (rows: SeedClose[]) => seedPriceHistory(db, rows) } }
}
