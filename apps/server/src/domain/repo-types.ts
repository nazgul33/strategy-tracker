import type { ISODate, RunState } from '@st/core'
import type { CaptureImageInsert, CaptureImageListing } from '../db/repos-vision'
import type { PendingStrategy } from './vision-records-types'
import type { CaptureChoiceRepo } from './capture-choice'
import type { CorrectionRepo } from './mr/correction-types'
import type { SellOrderType } from './mr/order-type'
import type { OrderRow } from './mr/sell-match'
import type { IbCorrectionRepo, IbCycleRepo, IbRefPriceRepo, IbRepos } from './ib/repo-types'
import type { PriceSplitPendingRepo, PriceSplitRepo } from './repo-types-splits'
import type { RunPauseCause, RunSplitRepo, SplitEventRepo } from './run-split-types'
import type { PriceBarRepo } from './repo-types-price-bars'
import type { SplitCalendarRepo } from './split-calendar-types'
import type { VrRepos } from './vr/repo-types'
import type { BrokerEvidenceRepo } from './pending-evidence'
import type { CaptureReadRepo, DecisionRecord, IntakeReads } from './vision-records-types'

export type { SplitCalendarRow, SplitCalendarRepo } from './split-calendar-types'
export { SPLIT_HOLD_FROM } from './run-split-types'
export type {
  AnswerWrites, NewRunSplitAnswer, RunPauseCause, RunRestore, RunSplitAnswerRow, RunSplitRepo, SplitAnswerKind, SplitClosedBy, SplitEventClose, SplitEventRepo,
  SplitEventRow, SplitEventWrite, SplitFound,
} from './run-split-types'
export type { BarSource, DayBar, HoldEvidence, PriceBarRepo, PriceBarStatusRow, SimBar } from './repo-types-price-bars'
export type {
  NewPendingSplit, NewPriceSplit, PendingSplitRow, PriceSplitPendingRepo, PriceSplitRepo, PriceSplitRow, Ratio, SplitWrite, SplitWriteOutcome,
} from './repo-types-splits'

export interface PendingDecisionPatch { side: 'buy' | 'sell'; shares: number; price: bigint; fee: number; filledOn: ISODate; bucketIdx: number }

export type FillSource = 'capture' | 'manual' | 'seed' | 'broker'

// orderType, orderPrice, orderedShares and orderTime are what the screenshot said about the order a fill was booked with (mr/order-type.ts);
// null or absent for a manual fill and a seed: nothing is known. A buy's orderType is always 'unknown' (the classifier reads sells only).
export interface FillRow {
  id: number; runId: number; bucketIdx: number; side: 'buy' | 'sell'; ticker: string; shares: number; price: bigint; fee: number; filledOn: ISODate; source: FillSource
  orderType?: SellOrderType | null; orderPrice?: bigint | null; orderedShares?: number | null; orderTime?: string | null
  /** The broker row a source 'broker' fill was booked from; absent or null: not a broker fill. */
  brokerFillId?: number | null
}

export type NewFill = Omit<FillRow, 'id'>

// The order identity fields are written only when present (null clears one); a replace in place of a waiting row writes all four.
export interface FillPatch {
  shares?: number; price?: bigint; fee?: number; filledOn?: ISODate
  orderType?: SellOrderType | null; orderPrice?: bigint | null; orderedShares?: number | null; orderTime?: string | null
  // A replace in place by a broker row: the fill becomes source 'broker' with that row's id.
  source?: 'broker'; brokerFillId?: number
}

export interface FillRepo {
  insert(fill: NewFill): Promise<void>
  listForRun(runId: number): Promise<FillRow[]>
  update(runId: number, fillId: number, patch: FillPatch): Promise<void>
  deleteById(runId: number, fillId: number): Promise<void>
  /** Re-points these fills of the run to a bucket in one statement; ids of another run are left alone. */
  moveToBucket(runId: number, fillIds: readonly number[], bucketIdx: number): Promise<void>
}

export type CaptureStatus = 'pending' | 'parsed' | 'unparseable' | 'duplicate' | 'confirmed'

/** `visionCallId`: the call that read it (left out: none is recorded). */
export interface NewCapture { runId: number; chatId: string | null; imageHash: string; status: CaptureStatus; visionCallId?: number | null; /** a band was applied to the image this capture stores (left out: false) */ masked?: boolean }

export interface CaptureRepo {
  findByHash(runId: number, hash: string): Promise<{ id: number; status: CaptureStatus } | null>
  /** `visionCallId`: a capture read again is the product of the newest call. */
  setStatus(id: number, status: 'parsed' | 'unparseable', visionCallId?: number): Promise<void>
  insert(c: NewCapture): Promise<{ inserted: boolean; id?: number }>
  /** A new image was stored for a capture that already existed: its flag follows the stored image. */
  setMasked(id: number, masked: boolean): Promise<void>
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
  /** The orders dated `date` whose status is `open` (what `/orders` lists). */
  listOpenForDate(date: string): Promise<OrderRecord[]>
  listForRun(runId: number, date?: string): Promise<OrderRecord[]>
  listForRunFrom(runId: number, fromDate: string): Promise<OrderRecord[]>
  markStale(date: string): Promise<number>
  /** An omitted reason leaves the stored one; null clears it. */
  setStatus(id: number, status: OrderStatus, cancelReason?: string | null): Promise<void>
  /** Makes these orders `open` again in one statement, their cancel reason cleared; an empty list writes nothing. */
  reopen(ids: number[]): Promise<void>
  /** The run's stale orders no recorded digest has named yet, lowest id first. */
  listUnreportedStale(runId: number): Promise<OrderRecord[]>
  /** Stamps reported_at on these orders; an empty list writes nothing. */
  markReported(ids: number[]): Promise<void>
}

export type PendingStatus = 'pending' | 'confirmed' | 'rejected'

export interface PendingRow {
  id: number; runId: number; ticker: string
  captureId: number | null; bucketIdx: number | null; side: 'buy' | 'sell'; shares: number; price: bigint
  fee: number | null; filledOn: ISODate; status: PendingStatus; createdAt: string
  /** The broker row the pending fill was read from; absent or null: not a broker row. A row never has both this and a captureId. */
  brokerFillId?: number | null
}

export type NewPending = Omit<PendingRow, 'id' | 'createdAt'>

export interface PendingEdit { side: 'buy' | 'sell'; shares: number; price: bigint; fee: number | null; filledOn: ISODate }

export interface PendingRepo {
  insert(p: NewPending): Promise<number>
  /** One transaction: the rows and, for `reads`, the reads of the intake (`reads.ofRows[i]` linked to the i-th row, `reads.others` as they are); the new ids in the order given. Nothing is written for no rows and no reads. */
  insertMany(rows: NewPending[], reads?: IntakeReads): Promise<number[]>
  listPending(): Promise<PendingRow[]>
  get(id: number): Promise<PendingRow | null>
  /** Stores the owner's edit on a row still pending (false, nothing written, otherwise). The read of the row is not touched. */
  update(id: number, patch: PendingEdit): Promise<boolean>
  hasLiveForCapture(captureId: number): Promise<boolean>
  hasConfirmedForCapture(captureId: number): Promise<boolean>
  /**
   * Flips a pending row (false, nothing written, unless it was pending). With `record` the flip, the decision of the row's read and the keep flag of
   * its image are one transaction: when the decision cannot be written, the row stays pending.
   */
  decide(id: number, status: 'confirmed' | 'rejected', edited?: PendingDecisionPatch, record?: DecisionRecord): Promise<boolean>
}

export type RunStatus = 'active' | 'paused' | 'closed'

export interface RunRow {
  id: number; strategyKey: string; ticker: string; name: string; poolCents: number; costPpm: number
  buyGapPpm: number; sellGapPpm: number; cutLossPpm: number; status: RunStatus; pauseCause: RunPauseCause | null; stateJson: string; createdAt: string
}

export interface NewRun {
  strategyKey: string; ticker: string; name: string; poolCents: number; costPpm: number
  buyGapPpm?: number; sellGapPpm?: number; cutLossPpm?: number; initialRunState?: RunState
  /** The broker account the run trades at; absent is an mPOP run. */
  brokerAccountId?: number
}

export class MrNameTakenError extends Error {
  constructor(name?: string) {
    super(name === undefined ? 'run name taken' : `run name taken: ${name}`)
    this.name = 'MrNameTakenError'
  }
}

export interface RunRepo {
  list(): Promise<RunRow[]>
  get(id: number): Promise<RunRow | null>
  /** The runs with these ids, in no particular order; unknown ids are skipped; an empty list runs no query. */
  getMany(ids: number[]): Promise<RunRow[]>
  /** MrNameTakenError on a duplicate name (names are unique across strategies). */
  create(input: NewRun): Promise<number>
  /** A status set here, and by `updateStatusMany`, has no pause cause. */
  updateStatus(id: number, status: RunStatus): Promise<void>
  updateStatusMany(ids: number[], from: RunStatus[], to: RunStatus): Promise<number>
  updatePool(id: number, poolCents: number): Promise<void>
  updateOrderShaping(id: number, v: { buyGapPpm: number; sellGapPpm: number; cutLossPpm: number }): Promise<void>
}

export interface RepoSurface {
  runRepo: Pick<RunRepo, 'list' | 'get' | 'create' | 'updateStatus'>
  bucketRepo: { loadState(runId: number): Promise<RunState>; saveState(runId: number, state: RunState): Promise<void> }
  orderRepo: OrderRepo
  // update/deleteById: rebook/delete history surface (Cash Model A rebuild).
  fillRepo: Pick<FillRepo, 'insert' | 'listForRun'> & Partial<Pick<FillRepo, 'update' | 'deleteById' | 'moveToBucket'>>
  pendingRepo: Omit<PendingRepo, 'get'>
  correctionRepo: CorrectionRepo
  captureRepo: CaptureRepo
  captureImageRepo: {
    insertIgnore(row: CaptureImageInsert): Promise<boolean>
    getBytes(captureId: number): Promise<{ mime: string; bytes: Buffer } | null>
    isKept(captureId: number): Promise<boolean>
    /** The capture is marked as a test sample. */
    isSample(captureId: number): Promise<boolean>
    setKeep(captureId: number): Promise<void>
    deleteFor(captureId: number): Promise<void>
    /** One transaction: only the image goes (calls, reads and decisions stay), and only a kept one that is not marked as a sample. */
    discard(captureId: number): Promise<'deleted' | 'not-found' | 'sample-marked' | 'rows-waiting'>
    /** The kept captures of a strategy that have a decision, newest first; the limit counts those only. */
    listKept(strategy: PendingStrategy, limit: number): Promise<CaptureImageListing[]>
  }
  /** What a decision reads and writes of the shared records: a waiting row's read, the reads that cite a correction, and whether a set-aside read keeps an image. */
  captureReadRepo: Pick<CaptureReadRepo, 'forPending' | 'forCorrection' | 'hasListedSetAside'>
  /** A broker row's order, by its broker fill id (`pendingEvidence`). */
  brokerEvidenceRepo: BrokerEvidenceRepo
  ledgerRepo: LedgerRepo
  notificationRepo: Pick<NotificationRepo, 'insert'>
  /** The split gate of a booking path reads what finding the run's open split reads (`OpenSplitRepos`). */
  runSplitRepo: RunSplitRepo
  splitEventRepo: SplitEventRepo
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
  /** What finding a run's open split reads beside the recorded splits and the calendar. */
  priceSplitPendingRepo: Pick<PriceSplitPendingRepo, 'list'>
  priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint; high: bigint | null }[]> }
  ibRefPriceRepo: Pick<IbRefPriceRepo, 'get'>
  ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>
  ibCycleRepo: Pick<IbCycleRepo, 'listForRun' | 'latest'>
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>
  settingsRepo: { getAll(): Promise<Record<string, string>> }
}

/** Runs `fn` on repositories bound to one database transaction: every write of `fn` commits together, and a throw rolls all of them back. */
export type InTransaction = <T>(fn: (repos: RepoSurface) => Promise<T>) => Promise<T>

/** What the morning pipeline needs beyond RepoSurface. */
export interface DayRepoSurface extends RepoSurface, VrRepos, IbRepos {
  ibRefPriceRepo: IbRepos['ibRefPriceRepo']
  ibCorrectionRepo: IbRepos['ibCorrectionRepo']
  ibCycleRepo: IbRepos['ibCycleRepo']
  /** The 04:30 job reads the stored closes of an IB run's ticker, each with the day's high when one is stored. */
  priceHistoryRepo: {
    listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint; high: bigint | null }[]>
    /** The first stored day of the ticker, null when it has none. */
    oldestDate(ticker: string): Promise<string | null>
    /** The newest stored day of the ticker, null when it has none: a split question's pre-fill reads that close. */
    latestDate(ticker: string): Promise<string | null>
  }
  priceSplitRepo: PriceSplitRepo
  priceSplitPendingRepo: PriceSplitPendingRepo
  /** The 04:30 job reads the calendar's entries of an IB run's ticker: an entry nothing has answered blocks the run. */
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>
  /** An IB run's parts carry the stored candles of the days its assumption may judge. */
  priceBarRepo: Pick<PriceBarRepo, 'barsOn'>
  /** Every VR run's cycle is held while a Telegram screenshot waits for its strategy. */
  captureChoiceRepo: Pick<CaptureChoiceRepo, 'listOpen'>
  bucketRepo: RepoSurface['bucketRepo'] & {
    /** One transaction, orders first: both are written or neither is. */
    saveStateWithOrders(runId: number, state: RunState, orders: NewOrder[]): Promise<void>
  }
}
