import type { ISODate } from '@st/core'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import type { CollectOutcome } from '../market/price-bars'

/** Why a ticker's candles are collected: a run is on it, the owner listed it, or a simulation asked for it. */
export type BarSource = 'run' | 'owner' | 'sim'
export interface PriceBarStatusRow {
  ticker: string
  source: BarSource
  count30m: number
  count1h: number
  oldest30m: number | null
  newest30m: number | null
  newestTradeDate30m: ISODate | null
  backfilled30m: boolean
  /** When the 30-minute backfill was last marked, in epoch milliseconds; null when it is not marked. */
  backfilled30mAt: number | null
  backfilled1h: boolean
  /** The New York day a simulation last asked for the ticker's candles (`tickers.useForSim`); null for never. */
  simUsedOn: ISODate | null
  /** The New York day the ticker's candles were last found in use (`tickers.setUse`); null for never. */
  usedOn: ISODate | null
  /** The New York day the owner was told the candles will be removed (`tickers.setUse`); null for not told. */
  removalToldOn: ISODate | null
  /** The ticker's candles are held for terms that changed (`tickers.hold`). */
  held: boolean
  /**
   * `at`: when it was held, in epoch milliseconds. The figures are what the check that held it saw; null for a hold made before they were kept.
   * `through`: the day the hold kept (see `tickers.hold`); null for a hold made before it was kept.
   */
  hold: { at: number; compared: number | null; differed: number | null; factorPpm: number | null; through: ISODate | null } | null
  /** When the owner was asked about the hold (`tickers.markAsked`), in epoch milliseconds; null for never, after a release or a restart and for a new hold. */
  askedAt: number | null
  /** The New York day of the last "Start again"; null for none. */
  restartedOn: ISODate | null
  /** When the ticker's row was made, in epoch milliseconds: the first time the app collected it. */
  createdAt: number
  /** What the last collection of the ticker ended in (`tickers.recordOutcome`); undefined for none yet and for a stored text the outcome list does not know. */
  lastOutcome: CollectOutcome | undefined
  /** When that outcome was recorded, in epoch milliseconds; null for none. */
  lastOutcomeAt: number | null
  /** How many collections in a row ended `failed` or `no-data`; any other outcome resets it to 0. */
  failStreak: number
  /** When the hold was last released (`tickers.release`), in epoch milliseconds; null for never, and after a new hold or a restart. */
  releasedAt: number | null
}
/**
 * What the check that holds a ticker saw: the candles compared, how many differed, the typical new-to-stored price ratio in
 * millionths (null for none) and the trade date of the newest candle that differed (null for none).
 */
export interface HoldEvidence { compared: number; differed: number; factorPpm: number | null; through: ISODate | null }
/** One stored 30-minute candle of a day: what a judgement of the day's price reads of it. */
export interface DayBar { startAt: number; tradeDate: ISODate; session: 'pre' | 'regular' | 'post'; high: bigint; close: bigint }
/** One stored candle of either size, as a simulation reads it. */
export interface SimBar { size: '30m' | '1h'; startAt: number; tradeDate: ISODate; session: 'pre' | 'regular' | 'post'; open: bigint; high: bigint; close: bigint }
export interface PriceBarRepo {
  /**
   * One transaction. First the ticker's provider splits are read (and locked against a split being recorded) and compared with
   * `expectSplits`, the key `providerSplitsKey` answered before the candles were fetched: when they differ the answer is
   * 'splits-changed' and nothing is written. Otherwise the bars dated `today` are written over any stored ones and the others
   * only where no row with that start exists.
   */
  store(ticker: string, size: BarSize, bars: readonly IntradayBar[], today: ISODate, expectSplits: string): Promise<'stored' | 'splits-changed'>
  /** The ticker's recorded provider splits as `<effectiveOn>:<numerator>/<denominator>`, oldest first, joined by a comma; '' for none. */
  providerSplitsKey(ticker: string): Promise<string>
  /** The stored close of each of these starts that has a row. */
  closesOn(ticker: string, size: BarSize, startAts: readonly number[]): Promise<Map<number, bigint>>
  newestStart(ticker: string, size: BarSize): Promise<number | null>
  /** The stored 30-minute candles of the ticker dated on one of these trade dates, ascending start, in one statement; no query for no date. */
  barsOn(ticker: string, tradeDates: readonly ISODate[]): Promise<DayBar[]>
  /** The ticker's stored candles of both sizes dated `from` through `to`, ascending start, then 30m before 1h. */
  simBars(ticker: string, from: ISODate, to: ISODate): Promise<SimBar[]>
  /**
   * For a held ticker, one transaction (the ticker's split rows are read with a lock first, as `store` does): every candle of the
   * ticker, both sizes, is deleted and `held_at`, the evidence (the day it kept included), `asked_at`, `released_at` and both backfill marks are cleared,
   * and `today`, the New York day of the restart, is kept (nothing clears it): a provider's split dated on or before it adjusts
   * none of the ticker's candles, which were fetched in the terms of that day. One of the two deleters of candles (`remove` is the other).
   * 'not-held' (nothing changed) for a ticker that is not held, 'not-found' for one with no row.
   */
  restart(ticker: string, today: ISODate): Promise<'restarted' | 'not-held' | 'not-found'>
  /**
   * One transaction (the ticker's split rows, then its row, are locked first, as `restart` does): every candle of the ticker, both
   * sizes, and then the ticker's row are deleted. False, with nothing deleted, for a ticker that has no row.
   * `expect`: the three use dates the caller read; when the row's dates differ now (a simulation or the check wrote one since),
   * nothing is deleted and the answer is false. The comparison is made on the locked row, before anything is deleted.
   */
  remove(ticker: string, expect?: { simUsedOn: ISODate | null; usedOn: ISODate | null; removalToldOn: ISODate | null }): Promise<boolean>
  /** Every collected ticker, ascending, in two aggregate queries; with a ticker, that ticker only (`[]` for one with no row). */
  status(ticker?: string): Promise<PriceBarStatusRow[]>
  tickers: {
    /** Adds the ticker; an existing row keeps its backfill marks and takes the given source. */
    ensure(ticker: string, source: BarSource): Promise<void>
    /**
     * A simulation asks for the ticker's candles on `today`: a ticker with no row gets one with the source `sim` ('made'); an
     * existing row keeps its source and marks. Either way `sim_used_on` is `today` and `removal_told_on` is cleared. 'existed'
     * when the row was there already (also when the call changed nothing).
     */
    useForSim(ticker: string, today: ISODate): Promise<'made' | 'existed'>
    /** Deletes the ticker's row when no candle of it is stored (one transaction, locked as `remove`); true when it was deleted. */
    dropIfEmpty(ticker: string): Promise<boolean>
    /** The tickers whose `sim_used_on` is on or after `from`, whatever their source, ascending. */
    simTickers(from: ISODate): Promise<string[]>
    /** Writes the fields it is given (`null` clears `removalToldOn`) and leaves the rest; nothing happens for a ticker with no row. */
    setUse(ticker: string, use: { usedOn?: ISODate; removalToldOn?: ISODate | null }): Promise<void>
    /** Stamps the size's backfill with the time of the call; false (nothing marked) for a ticker that was not ensured. */
    markBackfilled(ticker: string, size: BarSize): Promise<boolean>
    /** Clears the size's backfill mark, the other mark and the source staying; nothing happens for a ticker that was not ensured. */
    unmark(ticker: string, size: BarSize): Promise<void>
    /** `backfilled30mAt`: when the 30-minute backfill was last marked, in epoch milliseconds; null when it is not marked. */
    get(ticker: string): Promise<{ backfilled30m: boolean; backfilled1h: boolean; backfilled30mAt: number | null; held: boolean; heldThrough: ISODate | null; askedAt: number | null; restartedOn: ISODate | null } | null>
    /** Stamps `asked_at` with the database's now; nothing happens for a ticker that has no row. */
    markAsked(ticker: string): Promise<void>
    /**
     * Holds the ticker for changed terms: stamps `held_at` with the database's now when it is not set; a ticker with no row gets one,
     * with the source `run`. Given evidence, it replaces the three figures kept and keeps the later of the stored `through` and
     * the evidence's (a null one leaves the stored day); with none, everything stays as it was. A hold on a ticker that is not
     * held (a new hold) clears `asked_at`; one on a ticker that is already held leaves it.
     */
    hold(ticker: string, evidence?: HoldEvidence): Promise<void>
    /** Ends the hold and clears what it kept, the day and `asked_at` included, and stamps `released_at` with the database's now; nothing happens for a ticker that has no row. */
    release(ticker: string): Promise<void>
    /**
     * One UPDATE: stores the outcome and its time (the database's now) and moves `fail_streak`: one more for `failed` and `no-data`,
     * back to 0 for any other outcome. Nothing happens, and no row is made, for a ticker that has no row.
     */
    recordOutcome(ticker: string, outcome: CollectOutcome): Promise<void>
    /** The tickers whose stored source is this one, ascending. */
    withSource(source: BarSource): Promise<string[]>
    /** Clears `released_at` only while it still equals `releasedAt` (epoch milliseconds, as `status` read it): a release or hold made since is kept. */
    clearReleased(ticker: string, releasedAt: number): Promise<void>
  }
}
