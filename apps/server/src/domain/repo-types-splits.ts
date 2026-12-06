import type { ISODate } from '@st/core'
import type { BarRow } from '../db/repos-bars'
import type { IbClosing, IbOwnerAnswer } from './ib/repo-types'

export interface PriceSplitRow {
  ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; source: 'provider' | 'owner'
  recordedAt: string
  /** `recordedAt` as epoch milliseconds, read by the database (the string is in its time zone); absent from a row built in memory, the fakes' included. */
  recordedAtMs?: number
  /** An owner's row the owner said is another split than a provider's near it; absent: false. */
  keptApart?: boolean
}
export interface NewPriceSplit { ticker: string; effectiveOn: ISODate; numerator: number; denominator: number }

/** Two whole numbers: a split is numerator-for-denominator. */
export type Ratio = { numerator: number; denominator: number }

/** What `recordGroup` did with one member: it is written (`recorded`), took an owner's row (`replaced-owner`), changed a provider's ratio (`amended`) or was there (`exists`). */
export type SplitWriteOutcome = 'recorded' | 'replaced-owner' | 'amended' | 'exists'
export interface SplitWrite {
  effectiveOn: ISODate; outcome: SplitWriteOutcome
  /** The ratio the provider's row had before an amendment; null otherwise. */
  amendedFrom: Ratio | null
  /** The `price_history` rows of the ticker dated before the split that the adjustment updated; 0 for `exists`. */
  adjusted: number
}

export interface PriceSplitRepo {
  /** Ascending effectiveOn. */
  listForTicker(ticker: string): Promise<PriceSplitRow[]>
  /**
   * The single-row write of a provider's split: no `price_history` row is adjusted (the caller's bars are the refreshed
   * ones), `exists` for any provider's row of that day. One transaction: the split row with source `provider`, the candles adjusted, the bars
   * upserted (overwriting stored ones) and, when `lastCloseRef` is given, the price of the ticker's `ib_reference_prices` row for that day with
   * source `last-close`. 'replaced-owner' when an owner's row for that ticker and day was replaced (ratio and source, `kept_apart` reset) in
   * the same transaction. The tests and fixtures write with `record`; the recorder writes through `recordGroup`.
   */
  record(split: NewPriceSplit, bars: BarRow[], lastCloseRef: { tradeDate: ISODate; price: bigint } | null): Promise<'recorded' | 'replaced-owner' | 'exists'>
  /**
   * A provider's splits of one ticker, in one transaction, oldest first; one `SplitWrite` per member in that order. Per member, under the
   * row's lock: a provider's row of the same ratio is `exists`, nothing else written for it; a provider's row of another ratio is `amended`
   * (the ratio changes and prices and candles before it are multiplied by old over new); an owner's row is replaced (`replaced-owner`,
   * `kept_apart` reset); no row is `recorded`. A written member puts the ticker's `price_history` rows, then its candles, dated before it into
   * its terms. When any member was written: `bars` are upserted once (overwriting stored ones) and the `last-close` reference price of each
   * written member's day is rewritten from `refs`. The pending rows of every member's day, `exists` included, are deleted. A member that cannot
   * be written rolls back the whole group.
   * `historyFrom` bounds the `price_history` adjustment from below: only the rows dated on or after it (and before the member's day) are put
   * into the member's terms. It is the oldest stored day the caller read before it fetched `bars` (the refresh's first day), or the
   * split's own day when it read none before the split (nothing adjusted): a row stored since, older than that, is already on the provider's
   * current basis and must not be adjusted again. The candles are not bounded by it.
   */
  recordGroup(
    ticker: string, splits: readonly NewPriceSplit[], bars: BarRow[], refs: readonly { tradeDate: ISODate; price: bigint }[], historyFrom: ISODate,
  ): Promise<SplitWrite[]>
  /**
   * An owner's split: the row with source `owner`, no price touched; `recorded` is false when any row exists for that ticker and day.
   * With `answer`, one transaction: the owner's row, the delete of `replaceId` (of `entry.runId`), the insert of `entry` and the closing;
   * nothing is written when the owner's row cannot be inserted (`recorded` false) or a later step throws. `correctionId` is the entry's id.
   */
  recordOwner(split: NewPriceSplit, answer?: IbOwnerAnswer): Promise<{ recorded: boolean; correctionId: number | null }>
  /**
   * One transaction: the corrections `moves` get `effective_on = providerOn`, the owner's row of `ownerOn` is deleted, the closing is
   * written. False, nothing written, when no owner's row of that day is left. `moves` are re-dated by id only, so the caller passes the
   * answers dated the owner's day, worked out under the locks of every IB run on the ticker (`mergeMoves`).
   */
  mergeOwner(ticker: string, ownerOn: ISODate, providerOn: ISODate, moves: readonly number[], close?: { runId: number; closing: IbClosing }): Promise<boolean>
  /** Sets `kept_apart` on the owner's row of that day; false when there is none. */
  keepApart(ticker: string, ownerOn: ISODate): Promise<boolean>
  /**
   * Deletes the row when its source is `owner`; false otherwise. With `closing` (an accepted cycle end of an IB run, `ib_settles`' `close`
   * record with the open assumed days it books) the closing is written in the same transaction, and only when a row was deleted.
   */
  removeOwner(ticker: string, effectiveOn: ISODate, close?: { runId: number; closing: IbClosing }): Promise<boolean>
}

/** A provider's split the recorder has seen and not recorded yet; the times are epoch milliseconds read by the database. */
export interface PendingSplitRow { ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; quiet: boolean; firstSeenAtMs: number; lastTriedAtMs: number }
export type NewPendingSplit = Pick<PendingSplitRow, 'ticker' | 'effectiveOn' | 'numerator' | 'denominator' | 'quiet'>
export interface PriceSplitPendingRepo {
  /** Ascending effectiveOn; the times as epoch ms read by the database (`unix_timestamp(...) * 1000`). */
  list(ticker: string): Promise<PendingSplitRow[]>
  /** Every ticker with a row. */
  tickers(): Promise<string[]>
  /** Insert; on a duplicate key the ratio and `last_tried_at` (now) are updated, `first_seen_at` and `quiet` kept. */
  put(rows: readonly NewPendingSplit[]): Promise<void>
  /** `last_tried_at` = now for those days. */
  tried(ticker: string, days: readonly ISODate[]): Promise<void>
  remove(ticker: string, days: readonly ISODate[]): Promise<void>
}
