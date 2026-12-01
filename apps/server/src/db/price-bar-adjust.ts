import { and, eq, lt, sql } from 'drizzle-orm'
import type { AnyMySqlColumn } from 'drizzle-orm/mysql-core'
import * as s from './schema'
import type { DbOrTx } from './db-type'

/**
 * Puts the ticker's stored candles dated before a provider's split into the share terms of the split. A split is
 * numerator-for-denominator (2-for-1: numerator 2, denominator 1) and the provider's price of a day before it is the
 * traded price divided by the ratio, so a price becomes price * denominator / numerator, rounded half up to the myriadth,
 * and a volume becomes volume * numerator / denominator, rounded down. Both sizes are adjusted in one statement.
 * Integer arithmetic only: DIV is MariaDB's integer division, and `+ numerator` before `DIV 2 * numerator` is the half-up rounding.
 * The figures stay far below the BIGINT limit: a price is at most about 10^10 and a ratio part at most 10^6.
 * The ticker is already normalised.
 */
export async function adjustBarsBefore(q: DbOrTx, split: { ticker: string; effectiveOn: string; numerator: number; denominator: number }): Promise<void> {
  if (![split.numerator, split.denominator].every((v) => Number.isSafeInteger(v) && v > 0)) throw new Error('split ratio must be two positive whole numbers')
  // written into the statement, so that no driver can bind them as floating point
  const n = sql.raw(String(split.numerator))
  const d = sql.raw(String(split.denominator))
  const price = (col: AnyMySqlColumn) => sql`(${col} * ${d} * 2 + ${n}) DIV (2 * ${n})`
  await q.update(s.priceBars).set({
    open: price(s.priceBars.open),
    high: price(s.priceBars.high),
    low: price(s.priceBars.low),
    close: price(s.priceBars.close),
    volume: sql`${s.priceBars.volume} * ${n} DIV ${d}`,
  }).where(and(eq(s.priceBars.ticker, split.ticker), lt(s.priceBars.tradeDate, split.effectiveOn)))
}
