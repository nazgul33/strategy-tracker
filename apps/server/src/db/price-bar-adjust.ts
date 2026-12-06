import { and, eq, gte, lt, sql, type SQL } from 'drizzle-orm'
import type { AnyMySqlColumn } from 'drizzle-orm/mysql-core'
import * as s from './schema'
import type { DbOrTx } from './db-type'

/** The log line of a split that leaves a ticker's candles as they are because they were fetched after it was started again. */
export const skippedSplitLine = (ticker: string, effectiveOn: string, restartedOn: string): string =>
  `[price-bars] split of ${effectiveOn} not applied to ${ticker}'s candles: they were fetched after it was started again on ${restartedOn}`

function assertRatio(split: { numerator: number; denominator: number }): void {
  if (![split.numerator, split.denominator].every((v) => Number.isSafeInteger(v) && v > 0)) throw new Error('split ratio must be two positive whole numbers')
}

/** `col * d / n` rounded half up, whole numbers only (`n` and `d` are written into the statement); a null column stays null. */
const priceInTermsOf = (n: SQL, d: SQL) => (col: AnyMySqlColumn) => sql`(${col} * ${d} * 2 + ${n}) DIV (2 * ${n})`

/**
 * Puts the ticker's stored candles dated before a provider's split into the share terms of the split. A split is
 * numerator-for-denominator (2-for-1: numerator 2, denominator 1) and the provider's price of a day before it is the
 * traded price divided by the ratio, so a price becomes price * denominator / numerator, rounded half up to the myriadth,
 * and a volume becomes volume * numerator / denominator, rounded down. Both sizes are adjusted in one statement.
 * Integer arithmetic only: DIV is MariaDB's integer division, and `+ numerator` before `DIV 2 * numerator` is the half-up rounding.
 * The figures stay far below the BIGINT limit: a price is at most about 10^10 and a ratio part at most 10^6.
 * The ticker is already normalised.
 *
 * It adjusts nothing when the ticker was started again ("Start again", `restarted_on`) on or after the split's day: the candles it
 * fetched since are in the provider's terms of the restart, in which the split was already applied, and a second adjustment would
 * put them in terms of their own. The ticker's row is read (and locked) after the caller's split row and before any candle, the
 * order `priceBarRepo.store` and `restart` take their locks in.
 */
export async function adjustBarsBefore(q: DbOrTx, split: { ticker: string; effectiveOn: string; numerator: number; denominator: number }): Promise<void> {
  assertRatio(split)
  const [row] = await q.select({ restartedOn: s.priceBarTickers.restartedOn }).from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, split.ticker)).for('update')
  if (row?.restartedOn != null && row.restartedOn >= split.effectiveOn) {
    console.warn(skippedSplitLine(split.ticker, split.effectiveOn, row.restartedOn))
    return
  }
  // written into the statement, so that no driver can bind them as floating point
  const n = sql.raw(String(split.numerator))
  const d = sql.raw(String(split.denominator))
  const price = priceInTermsOf(n, d)
  await q.update(s.priceBars).set({
    open: price(s.priceBars.open),
    high: price(s.priceBars.high),
    low: price(s.priceBars.low),
    close: price(s.priceBars.close),
    volume: sql`${s.priceBars.volume} * ${n} DIV ${d}`,
  }).where(and(eq(s.priceBars.ticker, split.ticker), lt(s.priceBars.tradeDate, split.effectiveOn)))
}

/**
 * Puts the ticker's `price_history` rows dated from `from` up to (not including) a provider's split's day into its terms: open, high, low
 * and close become price * denominator / numerator, half up (`(col * d * 2 + n) DIV (2 * n)`); a null part stays null. `from` is the oldest
 * stored day the caller read before it fetched the refreshed bars: a row older than that was stored since, already on the provider's
 * current basis, and is left alone (the split's own day when nothing was stored before it). Answers `adjusted`, the rows matched
 * by the statement, not the rows whose value changed (mysql2 connects with FOUND_ROWS by default). The ticker is already normalised. Unlike the candles it has no restart exception.
 */
export async function adjustHistoryBefore(q: DbOrTx, split: { ticker: string; effectiveOn: string; numerator: number; denominator: number; from: string }): Promise<number> {
  assertRatio(split)
  const price = priceInTermsOf(sql.raw(String(split.numerator)), sql.raw(String(split.denominator)))
  const [res] = await q.update(s.priceHistory).set({
    open: price(s.priceHistory.open), high: price(s.priceHistory.high), low: price(s.priceHistory.low), close: price(s.priceHistory.close),
  }).where(and(eq(s.priceHistory.ticker, split.ticker), gte(s.priceHistory.tradeDate, split.from), lt(s.priceHistory.tradeDate, split.effectiveOn)))
  return res.affectedRows
}
