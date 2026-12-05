import type { ISODate, RunState } from '@st/core'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import type { BarRow } from '../db/repos-bars'
import type { CaptureImageInsert, CaptureImageListing } from '../db/repos-vision'
import type { CaptureChoiceRepo } from './capture-choice'
import type { CorrectionRepo } from './correction-types'
import type { OrderRow } from './sell-match'
import type { IbClosing, IbOwnerAnswer, IbRepos } from './ib/repo-types'
import type { SplitCalendarRepo } from './split-calendar-types'
import type { VrRepos } from './vr/repo-types'
import type { ReviewedPendingRow, VisionReviewInsert, VisionReviewRow } from './vision-review'

export type { SplitCalendarRow, SplitCalendarRepo } from './split-calendar-types'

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

export interface PriceSplitRow {
  ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; source: 'provider' | 'owner'
  recordedAt: string
  /** `recordedAt` as epoch milliseconds, read by the database (the string is in its time zone); absent from a row built in memory, the fakes' included. */
  recordedAtMs?: number
  /** An owner's row the owner said is another split than a provider's near it; absent: false. */
  keptApart?: boolean
}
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
   * ticker, both sizes, is deleted and `held_at`, the evidence (the day it kept included), `asked_at` and both backfill marks are cleared,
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
  /** Every collected ticker, ascending, in two aggregate queries. */
  status(): Promise<PriceBarStatusRow[]>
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
    /** Ends the hold and clears what it kept, the day and `asked_at` included; nothing happens for a ticker that has no row. */
    release(ticker: string): Promise<void>
  }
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
  /** The 04:30 job reads the calendar's entries of an IB run's ticker: an entry nothing has answered blocks the run. */
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>
  /** An IB run's parts carry the stored candles of the days its assumption may judge. */
  priceBarRepo: Pick<PriceBarRepo, 'barsOn'>
  /** Every VR run's cycle is held while a Telegram screenshot waits for its strategy. */
  captureChoiceRepo: Pick<CaptureChoiceRepo, 'countOpen'>
  bucketRepo: RepoSurface['bucketRepo'] & {
    /** One transaction, orders first: both are written or neither is. */
    saveStateWithOrders(runId: number, state: RunState, orders: NewOrder[]): Promise<void>
  }
}
