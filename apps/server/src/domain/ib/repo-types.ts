import type { ISODate } from '@st/core'
import type { IbDayKind, IbDayPlace, IbRef, IbSettings, IbSplits } from '@st/strategies/infinite-buying'
import type { RunStatus } from '../repo-types'
import type { IbClosing, IbSettledDayRepo, IbSettleRepo } from './repo-types-settle'
import type { SharedRunRow } from '../vr/repo-types'

export type IbHoldReason = 'owner' | 'split-suspected' | 'no-data'

export interface IbRunRow extends SharedRunRow, IbSettings {
  holdReason: 'split-suspected' | null
  /** The first day the run may assume fills for; null: it assumes none. */
  assumeFrom: ISODate | null
  /** The New York date the run was closed, set once with the status; null otherwise. */
  closedOn: ISODate | null
}
export interface NewIbRun extends IbSettings { ticker: string; name: string; costPpm: number; startDate: ISODate }
export class IbNameTakenError extends Error {
  constructor(name?: string) {
    super(name === undefined ? 'run name taken' : `run name taken: ${name}`)
    this.name = 'IbNameTakenError'
  }
}
export interface IbRunRepo {
  /** strategy_runs inner join ib_runs, ascending id. */
  list(): Promise<IbRunRow[]>
  get(id: number): Promise<IbRunRow | null>
  /** One transaction: strategy_runs, ib_runs (assume_from is the start date) and cycle 1. IbNameTakenError on a duplicate name. */
  create(input: NewIbRun): Promise<number>
  /**
   * Only a run that has an ib_runs row; the status and the hold reason are written together. For `closed` with `closedOn` given, closed_on
   * becomes COALESCE(closed_on, closedOn) in the same transaction; any other call leaves it.
   */
  updateStatus(id: number, status: RunStatus, holdReason: 'split-suspected' | null, closedOn?: ISODate): Promise<void>
  /**
   * One transaction: ib_runs (reverse_above_tenths only when s.reverseAboveTenths !== undefined, reverse_on_price only when s.reverseOnPrice !== undefined),
   * strategy_runs.cost_ppm, the latest cycle's cost_ppm, and with `rewrite`: the rewrite's cycle has its rows from `rewrite.from` on replaced by
   * `rewrite.rows`. No earlier cycle changes.
   */
  updateSettings(id: number, s: IbSettings, costPpm: number, rewrite?: IbReverseRewrite): Promise<void>
}

export interface IbCycleRow {
  id: number; runId: number; seq: number; startDate: ISODate; poolCents: number; surplusCents: number
  splits: IbSplits; volatilityPpm: number; costPpm: number
  /** The highest ib_fills.id of the run when the cycle opened, 0 for none. */
  openFillId: number
  /** The value the cycle opened with; null or absent: N − 1. */
  reverseAboveTenths?: number | null
  /** What the cycle opened with; absent: false. */
  reverseOnPrice?: boolean
  createdAt: string
}
export type NewIbCycle = Omit<IbCycleRow, 'id' | 'createdAt'>
export interface IbCycleRepo {
  /** Ascending seq. */
  listForRun(runId: number): Promise<IbCycleRow[]>
  latest(runId: number): Promise<IbCycleRow | null>
  /** Rejects a duplicate (runId, seq). */
  open(cycle: NewIbCycle): Promise<number>
}

/** A change of the reverse settings made inside a cycle, from `effectiveOn` on: the threshold (null is N − 1 again) and the price trigger. */
export interface IbReverseChangeRow {
  id: number; runId: number; cycleId: number; effectiveOn: ISODate; reverseAboveTenths: number | null; reverseOnPrice: boolean; createdAt: string
}
export type NewIbReverseChange = Pick<IbReverseChangeRow, 'runId' | 'cycleId' | 'effectiveOn' | 'reverseAboveTenths' | 'reverseOnPrice'>
/** The cycle's rows dated on or after `from` are replaced by `rows` (each dated on or after `from`). */
export interface IbReverseRewrite { runId: number; cycleId: number; from: ISODate; rows: NewIbReverseChange[] }
export interface IbReverseChangeRepo {
  /** Every change row of the run, ascending cycle id, then effective day (then id). */
  listForRun(runId: number): Promise<IbReverseChangeRow[]>
  /**
   * One transaction: deletes the run's row of `cycleId` dated `effectiveOn` and, when one was deleted, writes ib_runs.reverse_above_tenths = runTenths
   * and ib_runs.reverse_on_price = runOnPrice. False (nothing written) when there was no such row.
   */
  takeBack(runId: number, cycleId: number, effectiveOn: ISODate, runTenths: number | null, runOnPrice: boolean): Promise<boolean>
}

export interface IbFillRow {
  id: number; runId: number; side: 'buy' | 'sell'; shares: number; price: bigint; fee: number; filledOn: ISODate
  source: 'manual' | 'capture' | 'assumed'; orderKind: string | null
  /** The price of the order the fill answers, null when it is not known. */
  orderPrice: bigint | null
  /** Where in its day the fill happened; every fill booked before the column existed is `close`. */
  dayPart: IbDayPlace
  createdAt: string
}
/** `dayPart` absent: the fill is at the close. */
export type NewIbFill = Omit<IbFillRow, 'id' | 'createdAt' | 'dayPart'> & { dayPart?: IbDayPlace }
/** An edit never changes orderPrice, and changes the source only of an assumed fill, which becomes manual. `dayPart` absent: the stored one stays. */
export type IbFillPatch = Pick<IbFillRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind'> & { dayPart?: IbDayPlace }
export interface IbFillRepo {
  /** Ascending filledOn, then id. */
  listForRun(runId: number): Promise<IbFillRow[]>
  get(runId: number, id: number): Promise<IbFillRow | null>
  /** With `closing` (an accepted cycle end, decision 16): the write and the closing record, in one transaction; nothing of either stays when one fails. */
  insert(f: NewIbFill, closing?: IbClosing): Promise<number>
  update(runId: number, id: number, patch: IbFillPatch, closing?: IbClosing): Promise<void>
  deleteById(runId: number, id: number, closing?: IbClosing): Promise<void>
}

export interface IbCorrectionRow {
  id: number; runId: number; kind: 'split' | 'manual' | 'none' | 'cash'; effectiveOn: ISODate
  ratioNum: number | null; ratioDen: number | null; shares: number | null; avgPrice: bigint | null; amountCents: number | null
  note: string | null; createdAt: string
}
export type NewIbCorrection = Omit<IbCorrectionRow, 'id' | 'createdAt'>
/** A run's answer to an owner's split, written with the owner's row: `replaceId` is the run's own correction it replaces (null for none). */
export interface IbOwnerAnswer { entry: NewIbCorrection; replaceId: number | null; closing?: IbClosing }
export interface IbCorrectionRepo {
  /** Ascending effectiveOn, then id. */
  listForRun(runId: number): Promise<IbCorrectionRow[]>
  /** With `closing`: the correction and the closing record, in one transaction. */
  insert(c: NewIbCorrection, closing?: IbClosing): Promise<number>
  deleteById(runId: number, id: number): Promise<void>
}

export type IbSplitTrigger = 'closes' | 'missing' | 'premarket'
/** What raised a split hold: the two prices compared as compared (myriadths), null for a close that is missing. */
export interface IbHoldEvidence { splitTrigger: IbSplitTrigger; priceBefore: bigint | null; priceAfter: bigint | null }
/** The evidence is null or absent on every hold that is not a split hold and on every hold stored before it was kept. */
export interface IbHoldRow {
  id: number; runId: number; fromDate: ISODate; toDate: ISODate | null; reason: IbHoldReason
  splitTrigger?: IbSplitTrigger | null; priceBefore?: bigint | null; priceAfter?: bigint | null
}
export interface IbHoldRepo {
  /** Ascending fromDate, then id. */
  listForRun(runId: number): Promise<IbHoldRow[]>
  insert(h: Omit<IbHoldRow, 'id'>): Promise<number>
  /** Sets toDate on every row of the run where it is null; the row count. */
  closeOpen(runId: number, toDate: ISODate): Promise<number>
  /** Deletes the run's rows of reason 'no-data' whose from_date is `day`; the row count. */
  removeDayHold(runId: number, day: ISODate): Promise<number>
}

export interface IbRefPriceRow { ticker: string; tradeDate: ISODate; price: bigint; source: 'premarket' }
export interface IbRefPriceRepo {
  get(ticker: string, tradeDate: ISODate): Promise<IbRefPriceRow | null>
  /** The stored row, whichever writer won; the ticker is normalised with normTicker. */
  /** The stored row, whichever writer won; `inserted`: this call's insert wrote it. The ticker is normalised with normTicker. */
  insertIfAbsent(row: IbRefPriceRow): Promise<{ row: IbRefPriceRow; inserted: boolean }>
}

export type IbLogKind = 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused'
/** How an orders message reached the owner: not yet, on Telegram, on the web page, or not at all. */
export type IbDelivery = 'pending' | 'telegram' | 'web' | 'none'
export interface IbDayLogRow {
  id: number; runId: number; tradeDate: ISODate; kind: IbLogKind
  stateJson: string; ordersJson: string; explainJson: string; engineVersion: number; createdAt: string
  /** Null for a row that sends no message and for every row written before the column (read as delivered). */
  delivery: IbDelivery | null
}
/** A log row without its texts (the state, the orders and the explanation): what `latestForDate` answers, for the reads that only need the row's identity, kind or delivery. */
export type IbDayLogHead = Omit<IbDayLogRow, 'stateJson' | 'ordersJson' | 'explainJson'>
/** `at`: the moment the row is written, in epoch seconds, from the writer's own clock; absent, the database's now. */
export type NewIbDayLog = Omit<IbDayLogRow, 'id' | 'createdAt' | 'delivery'> & { at?: number; delivery?: IbDelivery | null }
/**
 * What the assumption reads of a morning or resend row: the orders as text and the cycle number of its state, null when the state has none.
 * `sentAt`: when the row was written, in epoch seconds (the column has second precision; rows of one second tie and the id orders them).
 */
export interface IbSentRow { id: number; tradeDate: ISODate; ordersJson: string; cycleSeq: number | null; sentAt: number; delivery: IbDelivery | null }
/** A reference source a log row may hold: today's, and `last-close`, which rows logged before G1 hold (no code writes it any more). */
export type IbLoggedRefSource = IbRef['source'] | 'last-close'

/** A log row's few fields, its state's read in SQL: each null when the state is not JSON, lacks the field or holds another type. `at`: epoch seconds of created_at. */
export interface IbLogLight {
  id: number; tradeDate: ISODate; kind: IbLogKind; at: number
  /** The state's integer cycleSeq, null when it holds none. */
  cycleSeq: number | null
  stateKind: IbDayKind | null; reverseDay: number | null; t: string | null
  refPrice: bigint | null; refSource: IbLoggedRefSource | null; lastClose: bigint | null
}
export type IbDayLogRowAt = IbDayLogRow & { at: number }
export interface IbDayLogRepo {
  insert(row: NewIbDayLog): Promise<number>
  get(runId: number, id: number): Promise<IbDayLogRow | null>
  /** The newest row of the given kinds dated `tradeDate`, without its texts (`IbDayLogHead`); `get` reads the whole row. */
  latestForDate(runId: number, tradeDate: ISODate, kinds: readonly IbLogKind[]): Promise<IbDayLogHead | null>
  /**
   * Rows of kind morning or resend with tradeDate on or after `from`, ascending id, without the state and the explanation.
   * `cycleSeq` is the integer `cycleSeq` of the row's state; null when the state is not JSON, has no such integer, or holds another kind of value.
   */
  listSent(runId: number, from: ISODate): Promise<IbSentRow[]>
  /** The same rows for the given trade dates only (every morning and resend row of those days, ascending id); none for no date. */
  sentForDates(runId: number, tradeDates: readonly ISODate[]): Promise<IbSentRow[]>
  /** Every row of the run, ascending id. */
  listLight(runId: number): Promise<IbLogLight[]>
  /** Every row of the run dated `tradeDate`, whole, ascending id. */
  listForDate(runId: number, tradeDate: ISODate): Promise<IbDayLogRowAt[]>
  /** Writes the row's delivery, by id. */
  setDelivery(id: number, delivery: IbDelivery): Promise<void>
  /** Every row whose delivery is 'pending' becomes 'none'; the count. */
  sweepPendingDelivery(): Promise<number>
}

export * from './repo-types-settle'

export type IbDayNoticeKind = 'take-profit' | 'settle-waiting' | 'split-fraction'
/** What the owner was told about a run on a day, kept only when the message was recorded, so that it is told once. */
export interface IbDayNoticeRepo {
  has(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind): Promise<boolean>
  /** Keeps that the owner was told; a second call for the same run, day and kind changes nothing and is no error. */
  put(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind): Promise<void>
  /** Forgets that the owner was told; no row is no error. */
  remove(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind): Promise<void>
}

export type IbPendingStatus = 'pending' | 'confirmed' | 'rejected'
export interface IbPendingRow {
  id: number; runId: number; captureId: number; side: 'buy' | 'sell'; shares: number; price: bigint
  /** Cents; null: worked out at confirm from the cycle's fee rate. */
  fee: number | null
  filledOn: ISODate
  /** False: the screenshot had no date and the reading day was used. */
  dateRead: boolean
  /** Price of the booked, waiting or rejected entry, or of another row of the same screenshot, this may duplicate. */
  dupPrice: bigint | null
  /** Read from the screenshot; null when the view has none or showed 0. */
  orderPrice: bigint | null
  /** The kind of the order the row was labelled against when it was stored; null for none (and for every row that predates the column). */
  orderKind: string | null
  status: IbPendingStatus; createdAt: string
  /** What the intake wrote, frozen at insert (`insertMany` copies the row's own values) and never edited; all null on a row from before they existed. */
  detectedSide: 'buy' | 'sell' | null; detectedShares: number | null; detectedPrice: bigint | null; detectedFee: number | null
  detectedFilledOn: ISODate | null
  /** The database's clock at insert; null marks a row from before the snapshot, which is never edited. */
  detectedAt: string | null
}
export type NewIbPending = Omit<IbPendingRow, 'id' | 'status' | 'createdAt' | 'orderKind' | 'detectedSide' | 'detectedShares' | 'detectedPrice' | 'detectedFee' | 'detectedFilledOn' | 'detectedAt'>
export type IbPendingPatch = Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind'>
export interface IbPendingRepo {
  /** Ascending filledOn, then id; every status when omitted. */
  listForRun(runId: number, status?: IbPendingStatus): Promise<IbPendingRow[]>
  /** Null for a row of another run. */
  get(runId: number, id: number): Promise<IbPendingRow | null>
  /** One transaction; the new ids in the order given, none (and nothing written) for an empty list. */
  insertMany(rows: NewIbPending[]): Promise<number[]>
  /** Only a row of this run that is still pending; false (nothing written) otherwise. */
  update(runId: number, id: number, patch: IbPendingPatch): Promise<boolean>
  /**
   * One transaction: the row goes from pending to confirmed, the fill is stored, the frozen record is written, for `keep` the capture's image
   * is flagged kept and, for `closing`, the closing record of an accepted cycle end is written. The fill id; null, with nothing written, when the row is not a pending row of this run. A fill that carries another run's id,
   * or a record that is not this row's, throws before anything is written. Nothing is written when any step fails.
   */
  confirm(runId: number, id: number, fill: NewIbFill, extra: { review: NewIbVisionReview; keep: boolean; closing?: IbClosing }): Promise<number | null>
  /**
   * One transaction: every row goes from pending to confirmed, its fill is stored and its record written, in the order given. The fill ids in that
   * order; null, with nothing written, when any row is not a pending row of this run. A fill that carries another run's id, or a record that is not
   * its row's, throws before anything is written. Never keeps an image.
   */
  confirmMany(runId: number, items: { id: number; fill: NewIbFill; review: NewIbVisionReview }[], closing?: IbClosing): Promise<number[] | null>
  /** Only a row of this run that is still pending: it is rejected, its record written and, for `keep`, the image flagged kept, in one transaction. */
  reject(runId: number, id: number, extra: { review: NewIbVisionReview; keep: boolean }): Promise<boolean>
  countPending(runId: number): Promise<number>
  hasPendingForCapture(captureId: number): Promise<boolean>
  /** A row of the capture in any status. */
  hasAnyForCapture(captureId: number): Promise<boolean>
}

/** What a decision froze: the values read from the screenshot, the values booked (null for a reject) and whether the owner changed something. */
export interface NewIbVisionReview {
  runId: number; captureId: number; pendingFillId: number; ticker: string; outcome: 'confirmed' | 'rejected'
  detectedSide: 'buy' | 'sell' | null; detectedShares: number | null; detectedPrice: bigint | null; detectedFilledOn: ISODate | null; detectedFee: number | null
  finalSide: 'buy' | 'sell' | null; finalShares: number | null; finalPrice: bigint | null; finalFilledOn: ISODate | null; finalFee: number | null
  edited: boolean
  feeOverridden: boolean
}
export type IbVisionReviewRow = NewIbVisionReview & { id: number; createdAt: string }
export interface IbVisionReviewRepo {
  /** Ascending id. */
  listForCaptures(captureIds: number[]): Promise<IbVisionReviewRow[]>
  deleteFor(captureId: number): Promise<void>
  /** One transaction: false, nothing deleted, unless the capture is kept and has an IB record; otherwise the image and those records go. */
  discard(captureId: number): Promise<boolean>
}

export interface IbRepos {
  ibRunRepo: IbRunRepo; ibCycleRepo: IbCycleRepo; ibFillRepo: IbFillRepo; ibCorrectionRepo: IbCorrectionRepo
  ibHoldRepo: IbHoldRepo; ibRefPriceRepo: IbRefPriceRepo; ibDayLogRepo: IbDayLogRepo; ibSettledDayRepo: IbSettledDayRepo; ibSettleRepo: IbSettleRepo
  ibPendingRepo: IbPendingRepo; ibVisionReviewRepo: IbVisionReviewRepo; ibDayNoticeRepo: IbDayNoticeRepo; ibReverseChangeRepo: IbReverseChangeRepo
}
