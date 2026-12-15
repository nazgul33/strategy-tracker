import type { ISODate } from '@st/core'
import type { VrCashKind, VrFormula, VrSettings } from '@st/strategies/value-rebalancing'
import type { RunStatus } from '../repo-types'
import type { DecisionRecord, IntakeReads } from '../vision-records-types'
import type { VrMarkKind } from './capture-match'

export interface SharedRunRow { id: number; strategyKey: string; ticker: string; name: string; costPpm: number; status: RunStatus; createdAt: string }
/** Reads strategy_runs for every strategy; an empty list runs no query. */
export interface SharedRunRepo { getMany(ids: number[]): Promise<SharedRunRow[]> }

export interface VrRunRow extends SharedRunRow, VrSettings { initialVCents: number }
export interface NewVrRun extends VrSettings { ticker: string; name: string; costPpm: number; initialVCents: number; openingCashCents: number; openedOn: ISODate }
export class VrNameTakenError extends Error {
  constructor(name?: string) {
    super(name === undefined ? 'run name taken' : `run name taken: ${name}`)
    this.name = 'VrNameTakenError'
  }
}
export interface VrRunRepo {
  /** strategy_runs inner join vr_runs, ascending id. */
  list(): Promise<VrRunRow[]>
  get(id: number): Promise<VrRunRow | null>
  /** One transaction: strategy_runs, vr_runs and the 'open' cash move. VrNameTakenError on a duplicate name. */
  create(input: NewVrRun): Promise<number>
  /** Only a run that has a vr_runs row. */
  updateStatus(id: number, status: RunStatus): Promise<void>
  updateSettings(id: number, s: VrSettings): Promise<void>
}

export interface VrCycleRow {
  id: number; runId: number; seq: number; scheduledStart: ISODate; startDate: ISODate
  vCents: number; bandMinCents: number; bandMaxCents: number; openShares: number; openPoolCents: number; buyBudgetCents: number
  buyLot: number; sellLot: number
  prevClose: bigint | null; evalCents: number | null; poolBeforeCents: number | null // null on cycle 1
  g: number; formula: VrFormula; depositCents: number; vKept: boolean
  /** The highest vr_fills.id of the run when the cycle opened, 0 for none: only later fills count toward the cycle's ladder and budget. */
  openFillId: number
  createdAt: string
}
export type NewVrCycle = Omit<VrCycleRow, 'id' | 'createdAt'>
export interface VrCashMoveRow { id: number; runId: number; kind: VrCashKind; amountCents: number; movedOn: ISODate; note: string | null; cycleId: number | null; createdAt: string }
export type NewVrCashMove = Omit<VrCashMoveRow, 'id' | 'createdAt'>
export interface VrCycleRepo {
  /** Ascending seq. */
  listForRun(runId: number): Promise<VrCycleRow[]>
  latest(runId: number): Promise<VrCycleRow | null>
  /** One transaction: the cycle row, then the deposit move carrying its id. Answers the inserted row. */
  open(cycle: NewVrCycle, deposit: Omit<NewVrCashMove, 'cycleId'> | null): Promise<VrCycleRow>
}

export interface VrFillRow {
  id: number; runId: number; side: 'buy' | 'sell'; shares: number; price: bigint; fee: number; filledOn: ISODate; source: 'manual' | 'capture'
  orderPrice: bigint | null    // read from the screenshot or typed; null when none was read or typed
  orderType: string | null      // the screenshot's order type (주문구분), as read; null for a typed fill or a view without the column
  orderedShares: number | null  // the screenshot's order quantity (주문수량), not the executed shares
  orderTime: string | null      // the screenshot's order time (주문시간) as HH:MM:SS
  createdAt: string
}
/** The identity fields are null when absent. */
export type NewVrFill = Omit<VrFillRow, 'id' | 'createdAt' | 'orderPrice' | 'orderType' | 'orderedShares' | 'orderTime'>
  & { orderPrice?: bigint | null; orderType?: string | null; orderedShares?: number | null; orderTime?: string | null }
/** `orderPrice` absent keeps the stored one (null clears it). */
export type VrFillPatch = Pick<VrFillRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'> & { orderPrice?: bigint | null }
export interface VrFillRepo {
  /** Ascending filledOn, then id. */
  listForRun(runId: number): Promise<VrFillRow[]>
  get(runId: number, id: number): Promise<VrFillRow | null>
  /** With `idem`, the key row is written in the same transaction as the fill. */
  insert(f: NewVrFill, idem?: VrIdempotencyWrite): Promise<number>
  update(runId: number, id: number, patch: VrFillPatch): Promise<void>
  deleteById(runId: number, id: number): Promise<void>
}

export type VrCashPatch = Pick<VrCashMoveRow, 'amountCents' | 'movedOn' | 'note'>
export interface VrCashRepo {
  /** Ascending movedOn, then id. */
  listForRun(runId: number): Promise<VrCashMoveRow[]>
  get(runId: number, id: number): Promise<VrCashMoveRow | null>
  /** With `idem`, the key row is written in the same transaction as the movement. */
  insert(m: NewVrCashMove, idem?: VrIdempotencyWrite): Promise<number>
  update(runId: number, id: number, patch: VrCashPatch): Promise<void>
  deleteById(runId: number, id: number): Promise<void>
}

export type VrPendingStatus = 'pending' | 'confirmed' | 'rejected'
export interface VrPendingRow {
  id: number; runId: number; captureId: number; side: 'buy' | 'sell'; shares: number; price: bigint
  fee: number | null            // null = compute from the run's trade cost at confirm
  filledOn: ISODate; dateRead: boolean   // false = the screenshot had no date and the reading day was used
  dupPrice: bigint | null       // price of the booked, waiting or rejected entry, or another row of the same screenshot, this may duplicate
  dupKind: VrMarkKind | null    // what the mark cites; null with a dupPrice = a row stored before kinds were kept
  dupOn: ISODate | null         // the cited entry's day, shares and known order price (null as dupKind)
  dupShares: number | null
  dupOrderPrice: bigint | null
  orderPrice: bigint | null     // read from the screenshot; null when the view has none or showed 0
  orderType: string | null      // identity fields as on VrFillRow; null when the view has no such column
  orderedShares: number | null
  orderTime: string | null
  status: VrPendingStatus; createdAt: string
}
/** The identity fields are null when absent. */
export type NewVrPending = Omit<VrPendingRow, 'id' | 'status' | 'createdAt' | 'orderType' | 'orderedShares' | 'orderTime' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'>
  & { orderType?: string | null; orderedShares?: number | null; orderTime?: string | null }
  & Partial<Pick<VrPendingRow, 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'>>
/** `orderPrice` absent keeps the stored one (null clears it); `dateRead` absent keeps the stored flag; the mark columns (`dupPrice` and the four others) are all kept when `dupPrice` is absent, else all replaced (an absent one is null). */
export type VrPendingPatch = Pick<VrPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>
  & { orderPrice?: bigint | null; dateRead?: boolean } & Partial<Pick<VrPendingRow, 'dupPrice' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'>>
/** `confirmReplacing` found a row no longer pending or a fill gone: nothing was written. */
export class VrPendingChangedError extends Error {
  constructor() {
    super('vr pending changed')
    this.name = 'VrPendingChangedError'
  }
}
/** `records`: the record of each row of `rowIds`, in that order (a row with no read has a null decision); written in the same transaction. One per row, else the replace is refused. */
export interface VrConfirmReplacing { runId: number; rowIds: number[]; deleteFillIds: number[]; fills: NewVrFill[]; records: DecisionRecord[] }
/**
 * What one press day writes (D-VR2). `confirm`: the rows to book with their fills and records, buys first (the fills get their ids in this order).
 * `clear`: the rows that equal a booked fill, flipped `confirmed` with their records and no fill. `stamp`: the order identity written onto a booked fill
 * with none (D23); its shares, price and fee stay.
 */
export interface VrDayWrite {
  runId: number
  confirm: { rowId: number; fill: NewVrFill; record: DecisionRecord }[]
  deleteFillIds: number[]
  clear: { rowId: number; record: DecisionRecord }[]
  stamp: { fillId: number; orderPrice: bigint | null; orderType: string | null; orderedShares: number | null; orderTime: string | null }[]
}
/** The most rows `listRejected` answers. */
export const VR_REJECTED_LIMIT = 50
export interface VrPendingRepo {
  /** Ascending filledOn, then id; every status when omitted. */
  listForRun(runId: number, status?: VrPendingStatus): Promise<VrPendingRow[]>
  get(runId: number, id: number): Promise<VrPendingRow | null>
  insertMany(rows: NewVrPending[]): Promise<number[]>
  /**
   * One transaction: the waiting rows, then the shown records (a record with `pendingIndex` points at `rows[pendingIndex]`), then `reads` (the read of
   * the i-th row linked to its new id, the others as they are); the ids of the rows. An index outside `rows` throws and writes nothing.
   */
  insertCapture(rows: NewVrPending[], shown: VrCaptureShown[], reads?: IntakeReads): Promise<number[]>
  /** Only a row still pending; false otherwise. */
  update(runId: number, id: number, patch: VrPendingPatch): Promise<boolean>
  /**
   * One transaction: mark the row confirmed if still pending, then insert the fill and write `record` (the decision of the row's read and the keep flag of
   * its image). The fill id, or null (nothing written) when the row was not pending; a record that cannot be written leaves the row pending.
   */
  confirm(runId: number, id: number, fill: NewVrFill, record: DecisionRecord): Promise<number | null>
  /** One transaction: mark every row confirmed, delete the fills `deleteFillIds` names (of this run only), insert the fills; the ids of the inserted fills, in order. VrPendingChangedError (nothing written) when a row is not pending or a fill is gone. */
  confirmReplacing(input: VrConfirmReplacing): Promise<number[]>
  /** One transaction: flip `confirm` rows and insert their fills, delete `deleteFillIds`, flip `clear` rows, write `stamp`, write every record. VrPendingChangedError (nothing written) when a row is not pending or a fill is gone. Answers the new fill ids in `confirm` order. */
  writeDay(input: VrDayWrite): Promise<number[]>
  /** Only a row still pending; the flip and `record` are one transaction. */
  reject(runId: number, id: number, record: DecisionRecord): Promise<boolean>
  /** Only a row still rejected, back to pending (a guarded update: its stored mark stays); false otherwise. */
  restore(runId: number, id: number): Promise<boolean>
  /** One transaction: the waiting row, and the set-aside read `readId` turned into a `row` read of it. The new row's id. */
  bringBack(row: NewVrPending, readId: number): Promise<number>
  /** The run's rejected rows, newest date first then newest id, at most `VR_REJECTED_LIMIT`; only rows dated on or after `sinceDate`, or taken in (`created_at`, UTC) on or after its start, when given. */
  listRejected(runId: number, sinceDate: ISODate | null): Promise<VrPendingRow[]>
  countPending(runId: number): Promise<number>
  hasPendingForCapture(captureId: number): Promise<boolean>
  /** A row of the capture in any status. */
  hasAnyForCapture(captureId: number): Promise<boolean>
}

/** What a screenshot showed on a day and side: a booked fill (`fillId`) or a waiting, confirmed or rejected row (`pendingId`); `updates` marks a row that updates the entry it points at (more of the same order executed). */
export interface VrShownRow {
  captureId: number; runId: number; filledOn: ISODate; side: 'buy' | 'sell'
  fillId: number | null; pendingId: number | null; updates: boolean
}
/** `fillId`, `pendingId` and `updates` absent are null, null and false. */
export type NewVrShown = Omit<VrShownRow, 'fillId' | 'pendingId' | 'updates'> & { fillId?: number | null; pendingId?: number | null; updates?: boolean }
/** A shown record of `insertCapture`: `pendingIndex` points at a row of the same insert and wins over `pendingId`. */
export type VrCaptureShown = NewVrShown & { pendingIndex?: number }
export interface VrCaptureShownRepo {
  insertMany(rows: NewVrShown[]): Promise<void>
  /** Ascending filledOn, then id; only days on or after `from` when given. */
  listForRun(runId: number, from?: ISODate): Promise<VrShownRow[]>
}

/**
 * The settings key that holds the highest `captures.id` at the first start after shown records were kept: a (day, side) whose newest
 * screenshot is at or below it was read without them, so Confirm all books its rows and replaces nothing there.
 */
export const VR_SHOWN_FROM = 'vrShownFrom'

/** The once-a-day messages a VR run sends: the held day, the split-held day and the cycle message. */
export type VrDayNoticeKind = 'vr-held' | 'vr-split-held' | 'vr-cycle'
export interface VrDayNoticeRepo {
  has(runId: number, day: ISODate, kind: VrDayNoticeKind): Promise<boolean>
  /** A second put of the same (run, day, kind) is ignored. */
  put(runId: number, day: ISODate, kind: VrDayNoticeKind): Promise<void>
  /** Removes the row of the (run, day, kind), if there is one: a notice claimed by a put whose send recorded nothing. */
  drop(runId: number, day: ISODate, kind: VrDayNoticeKind): Promise<void>
}

/** The key a keyed POST stores with its entry. */
export interface VrIdempotencyWrite { key: string; route: 'fill' | 'cash'; bodyHash: string }
export interface VrIdempotencyRow { route: 'fill' | 'cash'; bodyHash: string; entityId: number; createdAt: Date }
export interface VrIdempotencyRepo {
  get(runId: number, key: string): Promise<VrIdempotencyRow | null>
  /** Deletes every key stored before `olderThan`, of every run; the number deleted. */
  sweep(olderThan: Date): Promise<number>
}

export interface VrRepos {
  vrRunRepo: VrRunRepo; vrCycleRepo: VrCycleRepo; vrFillRepo: VrFillRepo; vrCashRepo: VrCashRepo; vrPendingRepo: VrPendingRepo
  vrDayNoticeRepo: VrDayNoticeRepo; vrIdempotencyRepo: VrIdempotencyRepo; vrCaptureShownRepo: VrCaptureShownRepo
}
