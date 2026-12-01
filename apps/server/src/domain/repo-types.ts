import type { ISODate, RunState } from '@st/core'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import type { CalendarSplit } from '@st/market-data/split-calendar'
import type { BarRow } from '../db/repos-bars'
import type { CaptureImageInsert, CaptureImageListing } from '../db/repos-vision'
import type { CaptureChoiceRepo } from './capture-choice'
import type { CorrectionRepo } from './correction-types'
import type { OrderRow } from './sell-match'
import type { IbRepos } from './ib/repo-types'
import type { VrRepos } from './vr/repo-types'
import type { ReviewedPendingRow, VisionReviewInsert, VisionReviewRow } from './vision-review'

// How a confirm treated the fee: left it alone, cleared it (feeCents: null), or set one.
export type FeeOverrideKind = 'none' | 'cleared' | 'set'

// feeOverride is optional so that existing patch literals stay as they are; bookUnlocked always sets it.
export interface PendingDecisionPatch { side: 'buy' | 'sell'; shares: number; price: bigint; fee: number; filledOn: ISODate; bucketIdx: number; feeOverride?: FeeOverrideKind }

export type FillSource = 'capture' | 'manual' | 'seed'

export interface FillRow { id: number; runId: number; bucketIdx: number; side: 'buy' | 'sell'; ticker: string; shares: number; price: bigint; fee: number; filledOn: ISODate; source: FillSource }

export type NewFill = Omit<FillRow, 'id'>

export interface FillPatch { shares?: number; price?: bigint; fee?: number; filledOn?: ISODate }

export interface FillRepo {
  insert(fill: NewFill): Promise<void>
  listForRun(runId: number): Promise<FillRow[]>
  update(runId: number, fillId: number, patch: FillPatch): Promise<void>
  deleteById(runId: number, fillId: number): Promise<void>
}

export type CaptureStatus = 'pending' | 'parsed' | 'unparseable' | 'duplicate' | 'confirmed'

export interface NewCapture { runId: number; chatId: string | null; imageHash: string; status: CaptureStatus }

export interface CaptureRepo {
  findByHash(runId: number, hash: string): Promise<{ id: number; status: CaptureStatus } | null>
  setStatus(id: number, status: 'parsed' | 'unparseable'): Promise<void>
  insert(c: NewCapture): Promise<{ inserted: boolean; id?: number }>
}

export interface LedgerRow { id: number; runId: number; ts: string; kind: string; amountCents: number; ref: string | null }

export type NewLedgerEntry = Omit<LedgerRow, 'id' | 'ts'>

export interface LedgerRepo {
  insert(l: NewLedgerEntry): Promise<void>
  listForRun(runId: number): Promise<LedgerRow[]>
}

export interface NotificationRow { id: number; runId: number | null; chatId: string; text: string; sentAt: string }

export type NewNotification = Omit<NotificationRow, 'id' | 'sentAt'>

export interface NotificationRepo {
  insert(n: NewNotification): Promise<void>
  listForRun(runId: number): Promise<NotificationRow[]>
  /** Newest first (id descending); only rows with id < before when before is not null. */
  listBefore(before: number | null, limit: number): Promise<NotificationRow[]>
}

export type OrderKind = 'buy_loc' | 'sell_loc' | 'market_sell' | 'stop_sell'
export type OrderStatus = 'open' | 'filled' | 'stale' | 'cancelled'

export interface OrderRecord extends OrderRow { kind: OrderKind; status: OrderStatus; skipReason: string | null; cancelReason: string | null; reportedAt: string | null }

export interface NewOrder { runId: number; tradeDate: ISODate; kind: OrderKind; bucketIdx: number; limitPrice: bigint; shares: number; status: OrderStatus }

export interface OrderRepo {
  insertMany(orders: NewOrder[]): Promise<void>
  get(id: number): Promise<OrderRecord | null>
  listForDate(date: string): Promise<OrderRecord[]>
  listForRun(runId: number, date?: string): Promise<OrderRecord[]>
  listForRunFrom(runId: number, fromDate: string): Promise<OrderRecord[]>
  markStale(date: string): Promise<number>
  setStatus(id: number, status: OrderStatus, cancelReason?: string): Promise<void>
  /** The run's stale orders no recorded digest has named yet, lowest id first. */
  listUnreportedStale(runId: number): Promise<OrderRecord[]>
  /** Stamps reported_at on these orders; an empty list writes nothing. */
  markReported(ids: number[]): Promise<void>
}

export type PendingStatus = 'pending' | 'confirmed' | 'rejected'

export interface PendingRow extends ReviewedPendingRow {
  captureId: number | null; bucketIdx: number | null; side: 'buy' | 'sell'; shares: number; price: bigint
  fee: number | null; filledOn: ISODate; status: PendingStatus; createdAt: string
  feeOverride?: FeeOverrideKind | null   // server-internal: how the confirm treated the fee; never sent to a client
  detectedOrderType?: string | null; detectedOrderPrice?: bigint | null; detectedOrderedShares?: number | null
}

export type NewPending = Omit<PendingRow, 'id' | 'createdAt'>

export interface PendingRepo {
  insert(p: NewPending): Promise<number>
  listPending(): Promise<PendingRow[]>
  get(id: number): Promise<PendingRow | null>
  hasLiveForCapture(captureId: number): Promise<boolean>
  hasConfirmedForCapture(captureId: number): Promise<boolean>
  decide(id: number, status: 'confirmed' | 'rejected', edited?: PendingDecisionPatch): Promise<boolean>
}

export type RunStatus = 'active' | 'paused' | 'closed'

export interface RunRow {
  id: number; strategyKey: string; ticker: string; name: string; poolCents: number; costPpm: number
  buyGapPpm: number; sellGapPpm: number; cutLossPpm: number; status: RunStatus; stateJson: string; createdAt: string
}

export interface NewRun {
  strategyKey: string; ticker: string; name: string; poolCents: number; costPpm: number
  buyGapPpm?: number; sellGapPpm?: number; cutLossPpm?: number; initialRunState?: RunState
}

export interface RunRepo {
  list(): Promise<RunRow[]>
  get(id: number): Promise<RunRow | null>
  /** The runs with these ids, in no particular order; unknown ids are skipped; an empty list runs no query. */
  getMany(ids: number[]): Promise<RunRow[]>
  create(input: NewRun): Promise<number>
  updateStatus(id: number, status: RunStatus): Promise<void>
  updateStatusMany(ids: number[], from: RunStatus[], to: RunStatus): Promise<number>
  updatePool(id: number, poolCents: number): Promise<void>
  updateOrderShaping(id: number, v: { buyGapPpm: number; sellGapPpm: number; cutLossPpm: number }): Promise<void>
}

export interface PriceSplitRow { ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; source: 'provider' | 'owner'; recordedAt: string }
export interface NewPriceSplit { ticker: string; effectiveOn: ISODate; numerator: number; denominator: number }
export interface PriceSplitRepo {
  /** Ascending effectiveOn. */
  listForTicker(ticker: string): Promise<PriceSplitRow[]>
  /**
   * A provider's split. One transaction: the split row with source `provider`, the bars (overwriting stored ones), and, when
   * `lastCloseRef` is given, the price of the ticker's `ib_reference_prices` row for that day with source `last-close`.
   * 'exists', with nothing written, when a provider's row is already there. 'replaced-owner' when an owner's row for that
   * ticker and day was replaced (ratio and source) in the same transaction.
   */
  record(split: NewPriceSplit, bars: BarRow[], lastCloseRef: { tradeDate: ISODate; price: bigint } | null): Promise<'recorded' | 'replaced-owner' | 'exists'>
  /** An owner's split: the row with source `owner`, no price touched. False when any row exists for that ticker and day. */
  recordOwner(split: NewPriceSplit): Promise<boolean>
  /** Deletes the row when its source is `owner`; false otherwise. */
  removeOwner(ticker: string, effectiveOn: ISODate): Promise<boolean>
}

export interface PriceBarStatusRow {
  ticker: string
  source: 'run' | 'owner'
  count30m: number
  count1h: number
  oldest30m: number | null
  newest30m: number | null
  newestTradeDate30m: ISODate | null
  backfilled30m: boolean
  backfilled1h: boolean
  /** The ticker's candles are held for terms that changed (`tickers.hold`). */
  held: boolean
  /** `at`: when it was held, in epoch milliseconds. The figures are what the check that held it saw; null for a hold made before they were kept. */
  hold: { at: number; compared: number | null; differed: number | null; factorPpm: number | null } | null
  /** When the owner was asked about the hold (`tickers.markAsked`), in epoch milliseconds; null for never, after a release or a restart and for a new hold. */
  askedAt: number | null
  /** The New York day of the last "Start again"; null for none. */
  restartedOn: ISODate | null
}
/**
 * What the check that holds a ticker saw: the candles compared, how many differed, the typical new-to-stored price ratio in
 * millionths (null for none) and the trade date of the newest candle that differed (null for none).
 */
export interface HoldEvidence { compared: number; differed: number; factorPpm: number | null; through: ISODate | null }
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
  /**
   * The close of the last regular-session 30-minute candle of each of the newest `days` trade dates that have one, newest date
   * first; with `through`, of the newest `days` dates on or before it.
   */
  lastRegularCloses(ticker: string, days: number, through?: ISODate): Promise<{ tradeDate: ISODate; close: bigint }[]>
  /**
   * For a held ticker, one transaction (the ticker's split rows are read with a lock first, as `store` does): every candle of the
   * ticker, both sizes, is deleted and `held_at`, the evidence (the day it kept included), `asked_at` and both backfill marks are cleared,
   * and `today`, the New York day of the restart, is kept (nothing clears it): a provider's split dated on or before it adjusts
   * none of the ticker's candles, which were fetched in the terms of that day. The only deleter of candles.
   * 'not-held' (nothing changed) for a ticker that is not held, 'not-found' for one with no row.
   */
  restart(ticker: string, today: ISODate): Promise<'restarted' | 'not-held' | 'not-found'>
  /** Every collected ticker, ascending, in two aggregate queries. */
  status(): Promise<PriceBarStatusRow[]>
  tickers: {
    /** Adds the ticker; an existing row keeps its backfill marks and takes the given source. */
    ensure(ticker: string, source: 'run' | 'owner'): Promise<void>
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
    /** Ends the hold and clears what it kept, the day and `asked_at` included; nothing happens for a ticker that has no row. */
    release(ticker: string): Promise<void>
  }
}

export interface SplitCalendarRow {
  id: number; ticker: string; effectiveOn: ISODate; numerator: number | null; denominator: number | null; ratioText: string
  source: 'nasdaq'; firstSeenAt: number; lastSeenAt: number; missed: number                    // instants in epoch ms; missed 2 or more is gone
  dismissedAt: number | null; askAfter: ISODate | null; acknowledgedAt: number | null          // the owner's decisions
  announcedAt: number | null; goneToldAt: number | null; askedAt: number | null                // what was told
}
export interface SplitCalendarRepo {
  /**
   * One transaction: every row inserted or updated (ratio, text, last_seen_at, missed = 0; no decision or told column is
   * touched); every stored row of the source dated on or after `from` that the answer lacks gets missed + 1. An empty answer
   * changes nothing.
   */
  applyAnswer(source: 'nasdaq', from: ISODate, rows: readonly CalendarSplit[]): Promise<void>
  isEmpty(): Promise<boolean>
  get(id: number): Promise<SplitCalendarRow | null>
  /** Ascending effectiveOn, then id. */
  listForTicker(ticker: string): Promise<SplitCalendarRow[]>
  /** The rows of these tickers dated on or after `from`, ascending effectiveOn, then id. */
  listForTickers(tickers: readonly string[], from: ISODate): Promise<SplitCalendarRow[]>
  /** dismissed_at = now */
  dismiss(id: number): Promise<void>
  /** dismissed_at = null */
  restore(id: number): Promise<void>
  watch(id: number, askAfter: ISODate): Promise<void>
  acknowledge(id: number): Promise<void>
  /** Stamps what was told (`announced_at`, `gone_told_at` or `asked_at`) with the database's now. */
  mark(id: number, what: 'announced' | 'goneTold' | 'asked'): Promise<void>
}

export interface RepoSurface {
  runRepo: Pick<RunRepo, 'list' | 'get' | 'create' | 'updateStatus'>
  bucketRepo: { loadState(runId: number): Promise<RunState>; saveState(runId: number, state: RunState): Promise<void> }
  orderRepo: OrderRepo
  // update/deleteById: rebook/delete history surface (Cash Model A rebuild).
  fillRepo: Pick<FillRepo, 'insert' | 'listForRun'> & Partial<Pick<FillRepo, 'update' | 'deleteById'>>
  pendingRepo: Omit<PendingRepo, 'get'>
  correctionRepo: CorrectionRepo
  captureRepo: CaptureRepo
  captureImageRepo: {
    insertIgnore(row: CaptureImageInsert): Promise<boolean>
    getBytes(captureId: number): Promise<{ mime: string; bytes: Buffer } | null>
    isKept(captureId: number): Promise<boolean>
    setKeep(captureId: number): Promise<void>
    deleteFor(captureId: number): Promise<void>
    /** One transaction: false, nothing deleted, unless the capture is kept and has a mean reversion record; otherwise the image and those records go. */
    discard(captureId: number): Promise<boolean>
    /** The kept captures that have a mean reversion record, newest first; the limit counts those only. */
    listKept(limit: number): Promise<CaptureImageListing[]>
  }
  visionReviewRepo: {
    insertIgnore(row: VisionReviewInsert): Promise<void>
    listForCaptures(captureIds: number[]): Promise<VisionReviewRow[]>
    deleteFor(captureId: number): Promise<void>
  }
  ledgerRepo: LedgerRepo
  notificationRepo: Pick<NotificationRepo, 'insert'>
}

/** What the morning pipeline needs beyond RepoSurface. */
export interface DayRepoSurface extends RepoSurface, VrRepos, IbRepos {
  /** The 04:30 job reads the stored closes of an IB run's ticker, each with the day's high when one is stored. */
  priceHistoryRepo: {
    listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint; high: bigint | null }[]>
    /** The first stored day of the ticker, null when it has none. */
    oldestDate(ticker: string): Promise<string | null>
  }
  priceSplitRepo: PriceSplitRepo
  /** Every VR run's cycle is held while a Telegram screenshot waits for its strategy. */
  captureChoiceRepo: Pick<CaptureChoiceRepo, 'countOpen'>
  bucketRepo: RepoSurface['bucketRepo'] & {
    /** One transaction, orders first: both are written or neither is. */
    saveStateWithOrders(runId: number, state: RunState, orders: NewOrder[]): Promise<void>
  }
}
